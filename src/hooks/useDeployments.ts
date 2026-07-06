import { useCallback, useEffect, useState } from 'react';

import { getDeployment, listDeployments, type TreasuryDeployment } from '../lib/storage';

export function useDeployments(): { deployments: TreasuryDeployment[]; reload: () => void } {
	const [deployments, setDeployments] = useState<TreasuryDeployment[]>([]);
	const reload = useCallback(() => setDeployments(listDeployments()), []);
	useEffect(reload, [reload]);
	return { deployments, reload };
}

export function useDeployment(id: string | undefined): {
	deployment: TreasuryDeployment | undefined;
	reload: () => void;
} {
	const [deployment, setDeployment] = useState<TreasuryDeployment | undefined>();
	const reload = useCallback(() => setDeployment(id ? getDeployment(id) : undefined), [id]);
	useEffect(reload, [reload]);
	return { deployment, reload };
}
