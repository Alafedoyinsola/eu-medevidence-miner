// Registers the miner on the Telegraph Diamond (Ethereum Sepolia testnet), from your own wallet.
// Follows the same on-chain call other Season II miners use. Testnet USDC has no value.
//
//   MINER_KEY=0x... PHASE=prep     node scripts/register.js   mint test USDC, approve the bond
//   MINER_KEY=0x... PHASE=register YAML_URL=https://.../miner.yaml node scripts/register.js
//   DRY_RUN=1 simulates every call and sends nothing.
//
// The wallet needs a little Sepolia ETH for gas (from any Sepolia faucet).
// Before registering it checks that the Diamond address is still the one published on
// anjoman.ai, and that the YAML served at YAML_URL is byte-identical to telegraph/miner.yaml.
// Never prints the key.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, formatEther, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const DIAMOND = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const USDC = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const RPC = process.env.RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
const DOCS = 'https://anjoman.ai/docs/protocol/addresses-and-params';
const YAML_FILE = process.env.YAML_FILE ?? 'telegraph/miner.yaml';
const INTENTS = (process.env.INTENTS ?? 'RESEARCH_QUERY_GENERAL,FACT_CHECK_GENERAL').split(',').map((s) => s.trim()).filter(Boolean);
const PRICE = BigInt(process.env.PRICE_MICRO_USDC ?? 10_000); // $0.01, the protocol floor
const DRY_RUN = process.env.DRY_RUN === '1';

const raw = process.env.MINER_KEY?.trim();
if (!raw) throw new Error('MINER_KEY is not set');
const miner = privateKeyToAccount(raw.startsWith('0x') ? raw : `0x${raw}`);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const erc20 = parseAbi(['function mint(address,uint256)', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)']);
const diamond = parseAbi(['function registerMiner(string,bytes32,address,uint256,string[]) returns (uint256)', 'function updateMiner(uint256,string,bytes32,address,uint256,string[]) returns (uint256)', 'function quoteMinerBond(uint256) view returns (uint256,uint256)', 'function minerBondOf(address) view returns (uint256,uint256,uint256)']);

async function send(label, req) {
  const sim = await pub.simulateContract({ ...req, account: miner });
  if (DRY_RUN) { console.log(JSON.stringify({ step: label, dryRun: true, result: sim.result === undefined ? null : String(sim.result) })); return sim.result; }
  const wallet = createWalletClient({ account: miner, chain: sepolia, transport: http(RPC) });
  const hash = await wallet.writeContract(sim.request);
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
  console.log(JSON.stringify({ step: label, hash, block: rc.blockNumber.toString(), status: rc.status }));
  if (rc.status !== 'success') throw new Error(`${label} reverted`);
  return sim.result;
}

async function state() {
  const [eth, usdc, allowance, bond] = await Promise.all([
    pub.getBalance({ address: miner.address }),
    pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [miner.address] }),
    pub.readContract({ address: USDC, abi: erc20, functionName: 'allowance', args: [miner.address, DIAMOND] }),
    // one bond covers all registrations of a wallet: a new one pays only what that bond is short of
    pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'minerBondOf', args: [miner.address] }).then(async ([n, usd]) => { const [total] = await pub.readContract({ address: DIAMOND, abi: diamond, functionName: 'quoteMinerBond', args: [n + BigInt(INTENTS.length)] }); return total > usd ? total - usd : 0n; }),
  ]);
  return { eth, usdc, allowance, bond };
}
const show = (s) => ({ wallet: miner.address, eth: formatEther(s.eth), usdc: Number(s.usdc) / 1e6, allowance: Number(s.allowance) / 1e6, bond: Number(s.bond) / 1e6 });

const docs = await (await fetch(DOCS)).text();
if (!docs.toLowerCase().includes(DIAMOND.toLowerCase())) throw new Error(`Diamond ${DIAMOND} is not on ${DOCS}; check the current address before registering`);

const before = await state();
console.log(JSON.stringify({ phase: process.env.PHASE, intents: INTENTS, before: show(before) }));

if (process.env.PHASE === 'prep') {
  const need = before.bond;
  if (before.usdc < need) await send('mint test USDC', { address: USDC, abi: erc20, functionName: 'mint', args: [miner.address, need] });
  if (before.allowance < before.bond) await send('approve bond', { address: USDC, abi: erc20, functionName: 'approve', args: [DIAMOND, need] });
} else if (process.env.PHASE === 'register' || process.env.PHASE === 'update') {
  const url = process.env.YAML_URL;
  if (!url) throw new Error('YAML_URL is not set (the public URL your miner.yaml is served from)');
  const local = createHash('sha256').update(readFileSync(YAML_FILE)).digest('hex');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YAML_URL returned ${res.status}`);
  const served = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
  if (served !== local) throw new Error(`served YAML hashes to ${served}, local file to ${local}; publish the same bytes`);
  if (process.env.PHASE === 'register') {
    if (before.allowance < before.bond || before.usdc < before.bond) throw new Error('bond not covered; run PHASE=prep first');
    const id = await send('registerMiner', { address: DIAMOND, abi: diamond, functionName: 'registerMiner', args: [url, `0x${local}`, miner.address, PRICE, INTENTS] });
    console.log(JSON.stringify({ registrationId: String(id), check: `https://devnode.telegraphprotocol.com/api/miners/${String(id)}` }));
  } else {
    // updateMiner keeps the registration id; a smaller intent set releases part of the bond.
    const regId = process.env.REGISTRATION_ID;
    if (!regId) throw new Error('REGISTRATION_ID is not set (the id from your MinerRegistered event)');
    const id = await send('updateMiner', { address: DIAMOND, abi: diamond, functionName: 'updateMiner', args: [BigInt(regId), url, `0x${local}`, miner.address, PRICE, INTENTS] });
    console.log(JSON.stringify({ registrationId: String(id), check: `https://devnode.telegraphprotocol.com/api/miners/${String(id)}` }));
  }
} else {
  throw new Error('set PHASE=prep, PHASE=register or PHASE=update');
}
console.log(JSON.stringify({ after: show(await state()) }));
