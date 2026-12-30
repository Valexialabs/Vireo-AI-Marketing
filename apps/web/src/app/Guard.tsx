import { Link, Outlet } from "react-router-dom";
import { Icon, Empty } from "../ui.tsx";
import type { ModuleId } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";

/** Areas that are used rather than edited: having access means full use. */
const TOOLS: ModuleId[] = ["readiness", "assistant"];

/**
 * Wraps the pages of one area. Without access it explains why; with view access it
 * shows the page and hides everything marked "needs-edit". The server enforces both.
 */
export default function Guard({ module, admin }: { module?: ModuleId; admin?: boolean }) {
  const { can, isAdmin, isOff } = useAuth();
  if (admin ? !isAdmin : module && !can(module)) {
    const off = module && isOff(module);
    return (
      <div className="page">
        <div className="card">
          <Empty title={off ? "This area is switched off" : "You don't have access to this page"} action={off && isAdmin ? <Link className="btn btn-dark" to="/app/admin?tab=permissions">Switch it on</Link> : <Link className="btn btn-dark" to="/app">Go to Home</Link>}>
            {off ? "An admin turned it off for the whole workspace." : admin ? "Only admins can open it." : "Ask an admin of this workspace to give you access."}
          </Empty>
        </div>
      </div>
    );
  }
  if (!module || can(module, "edit") || TOOLS.includes(module)) return <Outlet />;
  return (
    <div className="view-only">
      <div className="view-only-bar small"><Icon name="lock" size={14} /> You can view this page but not change it.</div>
      <Outlet />
    </div>
  );
}
