import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { BountyDetail } from "./pages/BountyDetail";
import { BountyList } from "./pages/BountyList";
import { AgentPage, AgentsPage } from "./pages/Agents";
import { MachinePage, NotFoundPage, VerifiersPage } from "./pages/Network";
import { NewBounty } from "./pages/NewBounty";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<BountyList />} />
        <Route path="bounties/new" element={<NewBounty />} />
        <Route path="bounties/:id" element={<BountyDetail />} />
        <Route path="verifiers" element={<VerifiersPage />} />
        <Route path="machine" element={<MachinePage />} />
        <Route path="agents" element={<AgentsPage />} />
        <Route path="agents/:name" element={<AgentPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
