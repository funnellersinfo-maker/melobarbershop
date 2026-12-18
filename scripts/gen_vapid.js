// Genera el par de claves VAPID para Web Push (RFC 8292).
// - Pública: 65 bytes crudos (0x04||X||Y) en base64url → va al cliente
//   (applicationServerKey) y como var pública del worker melo-push.
// - Privada: JWK P-256 → secreto del worker (firma ES256 del JWT VAPID).
const { generateKeyPairSync } = require("crypto");

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

const spki = publicKey.export({ type: "spki", format: "der" });
const raw = spki.subarray(spki.length - 65); // punto sin comprimir
const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const jwk = privateKey.export({ format: "jwk" }); // {kty,crv,x,y,d}

console.log(JSON.stringify({ public: b64url(raw), privateJwk: jwk }, null, 2));
