import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { BountyDetail } from "./pages/BountyDetail";
import { BountyList } from "./pages/BountyList";
import { AgentsPage, AttestorsPage, NotFoundPage, VerifiersPage } from "./pages/Network";
import { NewBounty } from "./pages/NewBounty";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<BountyList />} />
        <Route path="bounties/new" element={<NewBounty />} />
        <Route path="bounties/:id" element={<BountyDetail />} />
        <Route path="verifiers" element={<VerifiersPage />} />
        <Route path="attestors" element={<AttestorsPage />} />
        <Route path="agents" element={<AgentsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
