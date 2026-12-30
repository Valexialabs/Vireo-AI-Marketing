// npm run hash-password -- "your password"
// Prints a value for VIREO_ADMIN_PASSWORD_HASH.
import { hashPassword } from "../middleware/auth.ts";

const pw = process.argv[2];
if (!pw || pw.length < 12) {
  console.error('Usage: npm run hash-password -- "a password of at least 12 characters"');
  process.exit(1);
}
console.log(hashPassword(pw));
