import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Component, DestroyRef, OnInit, PLATFORM_ID, computed, inject } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
    EMPTY,
    Subject,
    catchError,
    distinctUntilChanged,
    exhaustMap,
    forkJoin,
    fromEvent,
    map,
    merge,
    of,
    startWith,
    switchMap,
    tap,
    timer,
} from 'rxjs';
import {
    ESTADOS_ACTIVOS_PANEL,
    EstadoActivoItem,
    KpiResponse,
    normalizarConteoEstados,
} from '@models/dashboard.model';
import { mensajeDeError } from '@utils/mensaje-error';
import { APP_ROLE_LABEL, AppRole, hasRoleAccess } from '@models/user.model';
import { AuthService } from '@contexts/auth/auth.service';
import { DashboardService } from '../../services/dashboard.service';
import { PuertoOrdenesTrabajo } from '@remote/service/ordenes-trabajo/servicio-ordenes-trabajo.port';
import { ServicioCuadrillas } from '@remote/service/ordenes-trabajo/servicio-cuadrillas.service';
import { ServicioRepuestos } from '@remote/service/catalogo/servicio-repuestos.service';
import { CuadrillaResumen, OrdenTrabajo } from '@remote/dto/orden-trabajo.dto';
import { Repuesto } from '@remote/dto/repuesto.dto';
import { CLASE_CSS_ESTADO_ORDEN, ETIQUETA_ESTADO_ORDEN } from '@models/orden-trabajo.model';

// 30 s: los KPIs son de las últimas 24 h, no cambian segundo a segundo, y cada
// consulta pasa por BFF → ms-report → Oracle en OCI.
const POLLING_INTERVAL_MS = 30_000;
const KPI_RANGE = 'last24h';

@Component({
    standalone: true,
    selector: 'app-dashboard',
    imports: [CommonModule, RouterLink],
    templateUrl: './dashboard.component.html',
    styleUrl: './dashboard.component.css',
})
export class DashboardComponent implements OnInit {
    private readonly authService = inject(AuthService);
    private readonly dashboardService = inject(DashboardService);
    private readonly servicioOrdenes = inject(PuertoOrdenesTrabajo);
    private readonly servicioCuadrillas = inject(ServicioCuadrillas);
    private readonly servicioRepuestos = inject(ServicioRepuestos);
    private readonly destroyRef = inject(DestroyRef);
    private readonly platformId = inject(PLATFORM_ID);
    private readonly refrescar$ = new Subject<void>();

    readonly etiquetaRol = APP_ROLE_LABEL;
    readonly etiquetaEstado = ETIQUETA_ESTADO_ORDEN;
    readonly claseCssEstado = CLASE_CSS_ESTADO_ORDEN;
    readonly intervaloSegundos = POLLING_INTERVAL_MS / 1000;
    readonly puedeVerKpis$ = toObservable(
        computed(() => hasRoleAccess(this.authService.currentUser()?.role, ['ADMIN', 'SUPERVISOR'])),
    ).pipe(distinctUntilChanged());

    kpis: KpiResponse | null = null;
    ordenesRecientes: OrdenTrabajo[] = [];
    cuadrillas: CuadrillaResumen[] = [];
    repuestos: Repuesto[] = [];
    cargando = false;
    mensajeError = '';
    ultimaActualizacion: Date | null = null;

    constructor() {
        this.authService.syncFromActiveAccount();
    }

    ngOnInit(): void {
        if (!isPlatformBrowser(this.platformId)) {
            return;
        }

        this.puedeVerKpis$
            .pipe(
                switchMap((permitido) => {
                    if (!permitido) {
                        this.kpis = null;
                        this.cargando = false;
                        this.mensajeError = '';
                        this.ultimaActualizacion = null;
                        return EMPTY;
                    }

                    // Solo consulta con la pestaña visible; al volver a ella refresca de inmediato.
                    const pestanaVisible$ = fromEvent(document, 'visibilitychange').pipe(
                        startWith(null),
                        map(() => document.visibilityState === 'visible'),
                        distinctUntilChanged(),
                    );

                    // Ejecuta inmediatamente y reinicia el ciclo cada vez que el usuario refresca manualmente.
                    return merge(of(void 0), this.refrescar$).pipe(
                        switchMap(() =>
                            pestanaVisible$.pipe(
                                switchMap((visible) => (visible ? timer(0, POLLING_INTERVAL_MS) : EMPTY)),
                            ),
                        ),
                        // exhaustMap (no switchMap): si el servidor tarda más que el intervalo, no
                        // cancela la consulta en curso para lanzar otra; espera a que termine.
                        exhaustMap(() => {
                            this.cargando = true;
                            // KPIs (ms-report, en memoria) se pintan apenas llegan sin esperar a Oracle (ms-workorders).
                            const kpis$ = this.dashboardService.getKpis(KPI_RANGE).pipe(
                                tap((kpis) => {
                                    this.kpis = kpis;
                                    this.mensajeError = '';
                                    this.ultimaActualizacion = new Date();
                                    this.cargando = false;
                                }),
                                catchError((err) => {
                                    this.mensajeError = mensajeDeError(err, 'consultar los KPIs operativos');
                                    this.cargando = false;
                                    return of(null);
                                }),
                            );

                            const ordenes$ = this.servicioOrdenes.listar({ pagina: 1, tamano: 10 }).pipe(
                                tap((ordenes) => {
                                    this.ordenesRecientes = (ordenes?.contenido ?? [])
                                        .filter((o) => o.estado !== 'CERRADA' && o.estado !== 'CANCELADA')
                                        .slice(0, 5);
                                }),
                                catchError(() => of(null)),
                            );

                            const cuadrillas$ = this.servicioCuadrillas.listar().pipe(
                                tap((cuadrillas) => {
                                    this.cuadrillas = cuadrillas;
                                }),
                                catchError(() => of([] as CuadrillaResumen[])),
                            );

                            const repuestos$ = this.servicioRepuestos.listar(true, true).pipe(
                                tap((repuestos) => {
                                    this.repuestos = repuestos;
                                }),
                                catchError(() => of([] as Repuesto[])),
                            );

                            return forkJoin({
                                kpis: kpis$,
                                ordenes: ordenes$,
                                cuadrillas: cuadrillas$,
                                repuestos: repuestos$,
                            });
                        }),
                    );
                }),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe();
    }

    get rolActual(): AppRole {
        return this.authService.currentUser()?.role ?? 'CLIENTE';
    }

    get puedeVerKpis(): boolean {
        return hasRoleAccess(this.rolActual, ['ADMIN', 'SUPERVISOR']);
    }

    get desgloseEstados(): EstadoActivoItem[] {
        const conteo = normalizarConteoEstados(this.kpis?.activeStatusCount);
        const total = ESTADOS_ACTIVOS_PANEL.reduce(
            (acc, item) => acc + (conteo[item.estado] ?? 0),
            0,
        );

        return ESTADOS_ACTIVOS_PANEL.map((item) => {
            const cantidad = conteo[item.estado] ?? 0;
            const porcentaje = total > 0 ? Math.round((cantidad / total) * 100) : 0;
            return { ...item, cantidad, porcentaje };
        });
    }

    get totalOrdenesActivas(): number {
        return this.desgloseEstados.reduce((acc, item) => acc + item.cantidad, 0);
    }

    get ordenesSinAsignar(): number {
        const conteo = normalizarConteoEstados(this.kpis?.activeStatusCount);
        return conteo['CREADA'] ?? 0;
    }

    get ordenesEnTerreno(): number {
        const conteo = normalizarConteoEstados(this.kpis?.activeStatusCount);
        return (conteo['EN_DESPLAZAMIENTO'] ?? 0) + (conteo['EN_EJECUCION'] ?? 0);
    }

    get facturableActivoConIva(): number {
        return this.ordenesRecientes.reduce((acc, o) => acc + Math.round((o.totalManoObra || 0) * 1.19), 0);
    }

    get cuadrillasDisponibles(): number {
        return this.cuadrillas.filter((c) => c.estado === 'DISPONIBLE').length;
    }

    get repuestosStockBajo(): number {
        return this.repuestos.filter((r) => r.stockDisponible <= r.stockMinimo).length;
    }

    conIva(neto: number): number {
        return Math.round((neto || 0) * 1.19);
    }

    get tiempoResolucionFormateado(): string {
        const minutos = this.kpis?.avgResolutionTimeMinutes;
        if (minutos == null || !Number.isFinite(minutos) || minutos <= 0) {
            return '0 min';
        }
        if (minutos < 60) {
            return `${minutos.toFixed(1)} min`;
        }

        let horas = Math.floor(minutos / 60);
        let minutosRestantes = Math.round(minutos % 60);
        if (minutosRestantes === 60) {
            horas += 1;
            minutosRestantes = 0;
        }
        return minutosRestantes > 0 ? `${horas} h ${minutosRestantes} min` : `${horas} h`;
    }

    get rutaAlternativaRol(): string {
        return this.rolActual === 'AUDITOR' ? '/audit' : '/home';
    }

    get etiquetaRutaAlternativaRol(): string {
        return this.rolActual === 'AUDITOR' ? 'Ir a Auditoría' : 'Ir a Órdenes de trabajo';
    }

    actualizarManual(): void {
        if (!this.puedeVerKpis) {
            return;
        }
        this.refrescar$.next();
    }

    limpiarError(): void {
        this.mensajeError = '';
    }
}
