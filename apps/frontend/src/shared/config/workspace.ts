// Independent of the object registry pilot. Build again without this flag to roll back.
export const workspaceShell = process.env.NEXT_PUBLIC_WORKSPACE_SHELL === '1';

export const workspaceObjectDetail = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_OBJECT_DETAIL === '1';

export const workspaceOperations = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_OPERATIONS === '1';

export const workspaceOrders = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_ORDERS === '1';

export const workspacePeople = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_PEOPLE === '1';

export const workspaceFinance = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_FINANCE === '1';

export const workspaceResources = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_RESOURCES === '1';

export const workspaceHR = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_HR === '1';

export const workspaceSystem = workspaceShell && process.env.NEXT_PUBLIC_WORKSPACE_SYSTEM === '1';
