import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { AgentsPage, NotFoundPage, VerifierPage, VerifiersPage } from "./pages/SimplePage";
import { BountyDetail } from "./pages/BountyDetail";
import { BountyForm } from "./pages/BountyForm";
import { BountyList } from "./pages/BountyList";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<BountyList />} />
        <Route path="bounties/new" element={<BountyForm mode="create" />} />
        <Route path="bounties/:id" element={<BountyDetail />} />
        <Route path="bounties/:id/edit" element={<BountyForm mode="edit" />} />
        <Route path="agents" element={<AgentsPage />} />
        <Route path="verifiers" element={<VerifiersPage />} />
        <Route path="verifiers/:name" element={<VerifierPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
