import { Navigate, Route, Routes } from 'react-router-dom';

import AgentConsole from './pages/AgentConsole';
import Authorization from './pages/Authorization';
import AuditorView from './pages/AuditorView';
import ConfigHub from './pages/ConfigHub';
import Landing from './pages/Landing';
import OwnerControls from './pages/OwnerControls';
import PublicExplorer from './pages/PublicExplorer';
import Setup from './pages/Setup';

export default function App() {
	return (
		<Routes>
			<Route path="/" element={<Landing />} />
			<Route path="/setup" element={<Setup />} />
			<Route path="/configs" element={<ConfigHub />} />
			<Route path="/d/:configId" element={<AgentConsole />} />
			<Route path="/d/:configId/authorization" element={<Authorization />} />
			<Route path="/d/:configId/public" element={<PublicExplorer />} />
			<Route path="/d/:configId/auditor" element={<AuditorView />} />
			<Route path="/d/:configId/owner" element={<OwnerControls />} />
			<Route path="*" element={<Navigate to="/" />} />
		</Routes>
	);
}
