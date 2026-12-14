import { AppRole } from '@models/user.model';

export type SeccionMenu = 'Operación' | 'Catálogo y Control' | 'Administración';

export interface NavItem {
    label: string;
    path: string;
    icon: string;
    roles: AppRole[];
    seccion: SeccionMenu;
}

// Pantallas propuestas por el caso (sección 6), filtradas por rol en el sidebar.
// 'home' se mantiene como path de Órdenes de trabajo porque ya está protegido
// end-to-end desde el login; renombrarlo a 'workorders' queda fuera de este ajuste.
export const NAV_ITEMS: NavItem[] = [
    { label: 'Dashboard', path: 'dashboard', icon: 'space_dashboard', roles: ['ADMIN', 'SUPERVISOR', 'CLIENTE', 'AUDITOR'], seccion: 'Operación' },
    { label: 'Órdenes de trabajo', path: 'home', icon: 'assignment', roles: ['ADMIN', 'SUPERVISOR', 'CLIENTE'], seccion: 'Operación' },
    { label: 'Portal Técnico', path: 'tecnico', icon: 'engineering', roles: ['TECNICO'], seccion: 'Operación' },
    { label: 'Cuadrillas y Técnicos', path: 'cuadrillas', icon: 'groups', roles: ['ADMIN', 'SUPERVISOR'], seccion: 'Operación' },
    { label: 'Catálogo técnico', path: 'catalog', icon: 'inventory_2', roles: ['ADMIN', 'SUPERVISOR', 'TECNICO'], seccion: 'Catálogo y Control' },
    { label: 'Servicios', path: 'servicios', icon: 'handyman', roles: ['SUPERADMIN'], seccion: 'Catálogo y Control' },
    { label: 'Reportería', path: 'reports', icon: 'insights', roles: ['ADMIN'], seccion: 'Catálogo y Control' },
    { label: 'Auditoría', path: 'audit', icon: 'fact_check', roles: ['ADMIN', 'AUDITOR'], seccion: 'Catálogo y Control' },
    // Administración
    { label: 'Usuarios', path: 'usuarios', icon: 'manage_accounts', roles: ['SUPERADMIN'], seccion: 'Administración' },
    { label: 'Técnicos', path: 'tecnicos', icon: 'build', roles: ['ADMIN', 'SUPERVISOR'], seccion: 'Administración' },
    { label: 'Clientes', path: 'clientes', icon: 'groups', roles: ['SUPERADMIN'], seccion: 'Administración' },
    { label: 'Proveedores', path: 'proveedores', icon: 'local_shipping', roles: ['SUPERADMIN'], seccion: 'Administración' },
    { label: 'Mensajería', path: 'mensajeria', icon: 'hub', roles: ['SUPERADMIN'], seccion: 'Administración' },
];
