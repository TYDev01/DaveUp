// npm run backup:key: make the pair of keys for backups. Shown once, saved nowhere.
import { generateX25519Identity, identityToRecipient } from "age-encryption";

const secret = await generateX25519Identity();
console.log(`
BACKUP_PUBLIC_KEY   ${await identityToRecipient(secret)}
  Set this on the backup service. It can only lock backups, not open them.

BACKUP_PRIVATE_KEY  ${secret}
  Opens every backup. Keep it in a password manager and on paper somewhere
  safe, and NOT on Railway, GitHub or any server. Without it the backups
  cannot be read by anyone, including DaveUp.
`);
