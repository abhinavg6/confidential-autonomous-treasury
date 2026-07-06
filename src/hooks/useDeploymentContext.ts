import { useMemo } from 'react';
import type { ContraClient, DiscreteLogTable } from 'ts-sdk';

import { useDeployment } from './useDeployments';
import { useDLogTable } from './useDLogTable';
import { coinType, createContraClient } from '../sdk';
import type { TreasuryDeployment } from '../lib/storage';

export interface DeploymentContext {
	deployment?: TreasuryDeployment;
	tokenType?: string;
	contraClient?: ContraClient;
	table: DiscreteLogTable | null;
	ready: boolean;
	reload: () => void;
}

export function useDeploymentContext(id: string | undefined): DeploymentContext {
	const { deployment, reload } = useDeployment(id);
	const table = useDLogTable(16);

	const contraClient = useMemo(() => {
		if (!deployment || !table) return undefined;
		return createContraClient(deployment, table);
	}, [deployment, table]);

	return {
		deployment,
		tokenType: deployment ? coinType(deployment) : undefined,
		contraClient,
		table,
		ready: Boolean(deployment && table && contraClient),
		reload,
	};
}
