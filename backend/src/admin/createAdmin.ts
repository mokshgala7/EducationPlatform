/**
 * Creates an administrator, or issues a new one-time password for an existing one, and prints the one-time password.
 * Usage: npm run admin:create -w backend -- <email> "<name>" [super_admin|admin|evaluator]
 * The password must be changed at the first sign-in. Run it against the database the API uses (MONGODB_URI).
 */
import "dotenv/config";
import mongoose from "mongoose";
import { adminRoles, type AdminRole } from "@bfsi/validation";
import { adminUsers, createAdmin, initAdminAuth, normaliseAdminEmail, resetAdminPassword } from "./auth";
import { audit, initAudit } from "./audit";

async function run() {
  const [email, name, role = "super_admin"] = process.argv.slice(2);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name || !adminRoles.includes(role as AdminRole))
    throw Error("Usage: admin:create <email> \"<name>\" [super_admin|admin|evaluator]");
  await mongoose.connect(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 8000 });
  try {
    await initAdminAuth();
    await initAudit();
    const existing = await adminUsers().findOne({ email: normaliseAdminEmail(email) });
    const actor = { id: "command-line", email: "command line", name: "Command line" };
    let password: string;
    if (existing) {
      password = await resetAdminPassword(existing._id);
      await audit(actor, "admin.password_reset", { target: existing.email });
      console.log(`Issued a new one-time password for ${existing.email} (${existing.role}).`);
    } else {
      const created = await createAdmin({ email, name, role: role as AdminRole }, "command line");
      password = created.password;
      await audit(actor, "admin.created", { target: created.user.email, details: created.user.role });
      console.log(`Created ${created.user.email} (${created.user.role}).`);
    }
    console.log(`One-time password: ${password}`);
    console.log("It must be changed at the first sign-in.");
  } finally {
    await mongoose.disconnect();
  }
}
run().catch(error => {
  console.error(error.message ?? "Could not create the administrator.");
  process.exitCode = 1;
});
