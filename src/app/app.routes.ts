import { Routes } from '@angular/router';
import { LoginComponent } from '@components/pages/1-login/login.component';
import { MainLayoutComponent } from '@components/layout/main-layout/main-layout.component';
import { authGuard } from '@contexts/auth/guards/auth.guard';
import { roleGuard } from '@contexts/auth/guards/role.guard';

// Carga diferida: el bundle inicial solo trae el login y el layout. Cada pantalla interna se
// descarga la primera vez que se visita (loadComponent), así el login abre rápido aunque la app crezca.
// '' muestra el login, la puerta de entrada real de la app. Microsoft siempre
// devuelve a '', así que es el login el que redirige a home a quien ya tiene sesión.
// El resto de las pantallas del caso (sección 6) comparten el layout
// (sidebar + topbar) y quedan detrás de authGuard (sesión) y, cuando
// corresponde, de roleGuard (autorización por rol).
export const routes: Routes = [
    {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('@components/pages/10-portal-cliente/portal-cliente.component').then((m) => m.PortalClienteComponent),
        data: { title: 'DigitalFix - Servicios y Repuestos' },
    },
    { path: 'login', component: LoginComponent },
    {
        path: 'establecer-clave',
        loadComponent: () => import('@components/pages/1-login/establecer-clave.component').then((m) => m.EstablecerClaveComponent),
        data: { title: 'Configurar contraseña' },
    },
    {
        path: 'seguimiento/:token',
        loadComponent: () => import('@components/pages/16-seguimiento/seguimiento-orden.component').then((m) => m.SeguimientoOrdenComponent),
        data: { title: 'Seguimiento de Orden' },
    },
    {
        path: '',
        component: MainLayoutComponent,
        canActivate: [authGuard],
        children: [
            {
                path: 'dashboard',
                loadComponent: () => import('./pages/dashboard/dashboard.component').then((m) => m.DashboardComponent),
                data: {
                    title: 'Dashboard',
                },
            },
            {
                path: 'home',
                loadComponent: () => import('@components/pages/2-home/home.component').then((m) => m.HomeComponent),
                canActivate: [roleGuard],
                data: { title: 'Órdenes de trabajo', roles: ['ADMIN', 'SUPERVISOR', 'CLIENTE'] },
            },
            {
                path: 'tecnico',
                loadComponent: () => import('@components/pages/15-portal-tecnico/portal-tecnico.component').then((m) => m.PortalTecnicoComponent),
                canActivate: [roleGuard],
                data: { title: 'Portal Técnico', roles: ['TECNICO'] },
            },
            {
                path: 'cuadrillas',
                loadComponent: () => import('@components/pages/13-cuadrillas/cuadrillas.component').then((m) => m.CuadrillasComponent),
                canActivate: [roleGuard],
                data: { title: 'Cuadrillas y Técnicos', roles: ['ADMIN', 'SUPERVISOR'] },
            },
            {
                path: 'catalog',
                loadComponent: () => import('@components/pages/3-catalogo/catalogo.component').then((m) => m.CatalogoComponent),
                canActivate: [roleGuard],
                data: { title: 'Catálogo técnico', roles: ['ADMIN', 'SUPERVISOR', 'TECNICO'] },
            },
            {
                path: 'reports',
                loadComponent: () => import('@components/pages/11-reporteria/reporteria.component').then((m) => m.ReporteriaComponent),
                canActivate: [roleGuard],
                data: { title: 'Reportería', roles: ['ADMIN'] },
            },
            {
                path: 'audit',
                loadComponent: () => import('@components/pages/12-auditoria/auditoria.component').then((m) => m.AuditoriaComponent),
                canActivate: [roleGuard],
                data: { title: 'Auditoría', roles: ['ADMIN', 'AUDITOR'] },
            },
            {
                path: 'usuarios',
                loadComponent: () => import('@components/pages/4-usuarios/usuarios.component').then((m) => m.UsuariosComponent),
                canActivate: [roleGuard],
                data: { title: 'Usuarios', roles: ['SUPERADMIN'] },
            },
            {
                path: 'tecnicos',
                loadComponent: () => import('@components/pages/14-tecnicos/tecnicos.component').then((m) => m.TecnicosComponent),
                canActivate: [roleGuard],
                data: { title: 'Técnicos', roles: ['ADMIN', 'SUPERVISOR'] },
            },
            {
                path: 'servicios',
                loadComponent: () => import('@components/pages/5-servicios/servicios.component').then((m) => m.ServiciosComponent),
                canActivate: [roleGuard],
                data: { title: 'Catálogo de servicios', roles: ['SUPERADMIN'] },
            },
            {
                path: 'clientes',
                loadComponent: () => import('@components/pages/6-clientes/clientes.component').then((m) => m.ClientesComponent),
                canActivate: [roleGuard],
                data: { title: 'Clientes', roles: ['SUPERADMIN'] },
            },
            {
                path: 'clientes/nuevo',
                loadComponent: () => import('@components/pages/6-clientes/cliente-form/cliente-form.component').then((m) => m.ClienteFormComponent),
                canActivate: [roleGuard],
                data: { title: 'Nuevo cliente', roles: ['SUPERADMIN'] },
            },
            {
                path: 'clientes/:id/editar',
                loadComponent: () => import('@components/pages/6-clientes/cliente-form/cliente-form.component').then((m) => m.ClienteFormComponent),
                canActivate: [roleGuard],
                data: { title: 'Editar cliente', roles: ['SUPERADMIN'] },
            },
            {
                path: 'proveedores',
                loadComponent: () => import('@components/pages/7-proveedores/proveedores.component').then((m) => m.ProveedoresComponent),
                canActivate: [roleGuard],
                data: { title: 'Proveedores', roles: ['SUPERADMIN'] },
            },
            {
                path: 'mensajeria',
                loadComponent: () => import('@components/pages/8-mensajeria/mensajeria.component').then((m) => m.MensajeriaComponent),
                canActivate: [roleGuard],
                data: { title: 'Mensajería', roles: ['SUPERADMIN'] },
            },
            // Home es hoy la única pantalla con datos reales; cuando Dashboard
            // esté implementado, este redirect por defecto debería apuntar ahí.
            { path: '', pathMatch: 'full', redirectTo: 'home' },
        ],
    },
    { path: '**', redirectTo: '' },
];
