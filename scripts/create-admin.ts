/**
 * Create (or reset the password of) an administrator.
 *
 *   npm run admin:create -- --email admin@example.org --name "Campaign Admin" [--role SUPER_ADMIN|DISTRICT_ADMIN] [--districts Nagpur,Wardha]
 *
 * The password is read from the ADMIN_PASSWORD environment variable, or prompted for
 * interactively, so it never appears in shell history.
 */
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { hashPassword, passwordPolicyError } from "../src/lib/auth/password";
import { Admin, ADMIN_ROLES, type AdminRole } from "../src/models/Admin";
import { logAudit } from "../src/services/audit";

async function readPassword(): Promise<string> {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pw = await rl.question("Password (min 12 chars, upper+lower+digit): ");
  rl.close();
  return pw;
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      role: { type: "string", default: "SUPER_ADMIN" },
      districts: { type: "string", default: "" },
    },
  });
  if (!values.email || !values.name) throw new Error('Usage: npm run admin:create -- --email you@example.org --name "Your Name"');
  const role = values.role as AdminRole;
  if (!ADMIN_ROLES.includes(role)) throw new Error(`--role must be one of ${ADMIN_ROLES.join(", ")}`);

  const password = await readPassword();
  const policy = passwordPolicyError(password);
  if (policy) throw new Error(policy);

  await connectDB();
  const email = values.email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const districts = values.districts.split(",").map((d) => d.trim()).filter(Boolean);
  const existing = await Admin.findOne({ email });
  if (existing) {
    existing.passwordHash = passwordHash;
    existing.name = values.name;
    existing.role = role;
    existing.assignedDistricts = districts;
    existing.isActive = true;
    existing.failedLoginCount = 0;
    existing.lockedUntil = null;
    existing.sessionVersion = (existing.sessionVersion ?? 0) + 1; // sign out existing sessions
    await existing.save();
    console.log(`Updated admin ${email} (${role}). Existing sessions were signed out.`);
  } else {
    const admin = await Admin.create({ email, name: values.name, role, assignedDistricts: districts, passwordHash });
    await logAudit({ action: "ADMIN_CREATED", actorEmail: "cli", entityType: "Admin", entityId: admin._id, metadata: { email, role } });
    console.log(`Created admin ${email} (${role}).`);
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
