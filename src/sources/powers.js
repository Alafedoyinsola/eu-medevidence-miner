/** A raised exponent written out before the tags go: "5.5 × 10<sup>14</sup>" is 10^14, not 1014 or 10. */
export const powers = (html) => String(html).replace(/((?:×|&times;|&#215;|\bx|\u00b7)(?:\s|&nbsp;|&#160;|<[^>]*>)*10)\s*<sup\b[^>]*>\s*([-−–]?)\s*(\d+)\s*<\/sup>/gi, (_, ten, sign, n) => `${ten}^${sign && '-'}${n}`);
