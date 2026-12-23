import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import { agentBrowserBlocked } from "./proctoring/agentGuard";
if (!agentBrowserBlocked()) createRoot(document.getElementById("root")!).render(<App />);
