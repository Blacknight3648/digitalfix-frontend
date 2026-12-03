import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { forkJoin, firstValueFrom } from 'rxjs';
import { PuertoOrdenesTrabajo } from '@remote/service/ordenes-trabajo/servicio-ordenes-trabajo.port';
import { AuthService } from '@contexts/auth/auth.service';
import { ServicioCatalogoServicios } from '@remote/service/catalogo/servicio-catalogo.service';
import { ServicioRepuestos } from '@remote/service/catalogo/servicio-repuestos.service';
import { OrdenTrabajo } from '@remote/dto/orden-trabajo.dto';
import { ServicioCatalogo } from '@remote/dto/catalogo-servicio.dto';
import { Repuesto } from '@remote/dto/repuesto.dto';
import { NotificacionesService } from '@components/ui/notificaciones/notificaciones.service';
import { environment } from '@config/environment';
import { mensajeDeError } from '@utils/mensaje-error';

type VistaTecnico = 'ordenes' | 'atencion' | 'repuestos' | 'catalogo';
type SubVistaOrdenes = 'historial' | 'activas';

interface ItemRepuestoTecnico {
  repuesto: Repuesto;
  cantidad: number;
  precioConIva: number;
}

@Component({
  standalone: true,
  selector: 'app-portal-tecnico',
  imports: [CommonModule, FormsModule],
  templateUrl: './portal-tecnico.component.html',
  styleUrl: './portal-tecnico.component.css',
})
export class PortalTecnicoComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly servicioOrdenes = inject(PuertoOrdenesTrabajo);
  private readonly servicioCatalogo = inject(ServicioCatalogoServicios);
  private readonly servicioRepuestos = inject(ServicioRepuestos);
  private readonly notificaciones = inject(NotificacionesService);

  readonly vista = signal<VistaTecnico>('ordenes');
  readonly subVistaOrdenes = signal<SubVistaOrdenes>('activas');
  readonly filtroTexto = signal('');
  readonly cargando = signal(false);
  readonly procesando = signal(false);

  readonly ordenes = signal<OrdenTrabajo[]>([]);
  readonly servicios = signal<ServicioCatalogo[]>([]);
  readonly repuestos = signal<Repuesto[]>([]);
  readonly ordenActiva = signal<OrdenTrabajo | null>(null);
  readonly otRepuestosId = signal<number | null>(null);

  // Reposición en atención actual vs Reserva para futura atención
  readonly reposiciones = signal<ItemRepuestoTecnico[]>([]);
  readonly reservas = signal<ItemRepuestoTecnico[]>([]);

  // Campos de cierre y solicitud derivada
  observacionesCierre = '';
  clienteNombreNotif = '';
  clienteCorreoNotif = '';
  clienteTelefonoNotif = '+56900000000';
  derivadaIdServicio: number | null = null;
  derivadaFecha = '';
  derivadaNotas = '';

  readonly ordenesVisibles = computed(() => {
    const user = this.authService.currentUser();
    const todas = this.ordenes();
    if (!user || user.role !== 'TECNICO') {
      return todas;
    }
    const userId = user.id;
    return todas.filter((ot) => {
      if (!ot.cuadrilla && ot.estado === 'CREADA') {
        return true;
      }
      if (!userId) {
        return !!ot.cuadrilla;
      }
      const enCuadrilla =
        !!ot.cuadrilla &&
        (ot.cuadrilla.idTecnicoLider === userId || (ot.cuadrilla.miembros ?? []).includes(userId));
      const enServicio = (ot.servicios ?? []).some((s) => s.idTecnico === userId);
      return enCuadrilla || enServicio;
    });
  });

  readonly ordenesEnEjecucion = computed(() =>
    this.ordenesVisibles().filter((ot) => ot.estado === 'EN_EJECUCION'),
  );

  readonly ordenRepuestosSeleccionada = computed<OrdenTrabajo | null>(() => {
    const enEjecucion = this.ordenesEnEjecucion();
    if (enEjecucion.length === 0) return null;
    const idSel = this.otRepuestosId();
    if (idSel != null) {
      const found = enEjecucion.find((o) => o.idOrdenTrabajo === idSel);
      if (found) return found;
    }
    const activa = this.ordenActiva();
    if (activa && activa.estado === 'EN_EJECUCION') {
      return enEjecucion.find((o) => o.idOrdenTrabajo === activa.idOrdenTrabajo) ?? activa;
    }
    return enEjecucion[0];
  });

  readonly ordenesFiltradas = computed(() => {
    const sub = this.subVistaOrdenes();
    const q = this.filtroTexto().trim().toLowerCase();

    return this.ordenesVisibles().filter((ot) => {
      const esHistorial = ot.estado === 'CERRADA' || ot.estado === 'CANCELADA';
      if (sub === 'activas' && esHistorial) return false;
      if (sub === 'historial' && !esHistorial) return false;

      if (!q) return true;
      const num = `#${ot.idOrdenTrabajo}`;
      const cli = (ot.cliente?.nombreCompleto || '').toLowerCase();
      const rut = (ot.cliente?.rut || '').toLowerCase();
      return (
        num.includes(q) ||
        String(ot.idOrdenTrabajo).includes(q) ||
        cli.includes(q) ||
        rut.includes(q)
      );
    });
  });

  readonly totalReposicionConIva = computed(() =>
    this.reposiciones().reduce((acc, r) => acc + r.precioConIva * r.cantidad, 0),
  );

  readonly totalReservaConIva = computed(() =>
    this.reservas().reduce((acc, r) => acc + r.precioConIva * r.cantidad, 0),
  );

  ngOnInit(): void {
    const enTresDias = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    this.derivadaFecha = enTresDias;
    this.cargarDatos();
  }

  conIva(neto: number): number {
    return Math.round(neto * 1.19);
  }

  cargarDatos(): void {
    this.cargando.set(true);
    forkJoin({
      ordenes: this.servicioOrdenes.listar({ pagina: 1, tamano: 50 }),
      servicios: this.servicioCatalogo.listar(true),
      repuestos: this.servicioRepuestos.listar(true),
    }).subscribe({
      next: ({ ordenes, servicios, repuestos }) => {
        this.ordenes.set(ordenes.contenido);
        this.servicios.set(servicios);
        this.repuestos.set(repuestos);
        if (!this.derivadaIdServicio && servicios.length > 0) {
          this.derivadaIdServicio = servicios[0].idServicio;
        }
        const activa = this.ordenesVisibles().find((o) => o.estado === 'EN_EJECUCION');
        if (activa && !this.ordenActiva()) {
          this.ordenActiva.set(activa);
          this.otRepuestosId.set(activa.idOrdenTrabajo);
          this.observacionesCierre = activa.observaciones || '';
          this.clienteNombreNotif = activa.cliente?.nombreCompleto || '';
          this.clienteCorreoNotif = activa.cliente?.email || '';
          this.clienteTelefonoNotif = activa.cliente?.telefono || '+56900000000';
        }
        this.cargando.set(false);
      },
      error: (err) => {
        this.notificaciones.error(mensajeDeError(err, 'cargar datos del portal técnico'));
        this.cargando.set(false);
      },
    });
  }

  puedeTomarTrabajo(ot: OrdenTrabajo): boolean {
    return ot.estado === 'CREADA' && !ot.cuadrilla;
  }

  puedeIniciarAtencion(ot: OrdenTrabajo): boolean {
    const user = this.authService.currentUser();
    if (!user || user.role !== 'TECNICO') {
      return !this.puedeTomarTrabajo(ot);
    }
    const userId = user.id;
    if (!userId) {
      return !!ot.cuadrilla;
    }
    const enCuadrilla =
      !!ot.cuadrilla &&
      (ot.cuadrilla.idTecnicoLider === userId || (ot.cuadrilla.miembros ?? []).includes(userId));
    const enServicio = (ot.servicios ?? []).some((s) => s.idTecnico === userId);
    return enCuadrilla || enServicio;
  }

  async tomarTrabajo(ot: OrdenTrabajo): Promise<void> {
    const userId = this.authService.currentUser()?.id;
    if (!userId) {
      this.notificaciones.error('No se pudo identificar tu usuario técnico para tomar el trabajo.');
      return;
    }
    this.procesando.set(true);
    try {
      const actualizada = await firstValueFrom(
        this.http.post<OrdenTrabajo>(`${environment.bffUrl}/api/ordenes-trabajo/${ot.idOrdenTrabajo}/tomar`, {
          idTecnico: userId,
        }),
      );
      this.ordenes.update((list) => list.map((o) => (o.idOrdenTrabajo === actualizada.idOrdenTrabajo ? actualizada : o)));
      this.notificaciones.exito(`Tomaste la OT #${actualizada.idOrdenTrabajo}. Ya puedes iniciar la atención.`);
    } catch (err) {
      this.notificaciones.error(mensajeDeError(err, 'tomar el trabajo'));
    } finally {
      this.procesando.set(false);
    }
  }

  async iniciarAtencion(ot: OrdenTrabajo): Promise<void> {
    if (!this.puedeIniciarAtencion(ot)) {
      this.notificaciones.error('Esta orden no pertenece a tu cuadrilla. Debes tomar el trabajo primero.');
      return;
    }
    this.procesando.set(true);
    try {
      let actualizada = ot;
      if (ot.estado === 'CREADA' || ot.estado === 'ASIGNADA' || ot.estado === 'EN_DESPLAZAMIENTO') {
        actualizada = await firstValueFrom(this.servicioOrdenes.cambiarEstado(ot.idOrdenTrabajo, 'EN_EJECUCION'));
      }
      this.ordenActiva.set(actualizada);
      this.otRepuestosId.set(actualizada.idOrdenTrabajo);
      this.observacionesCierre = actualizada.observaciones || '';
      this.clienteNombreNotif = actualizada.cliente?.nombreCompleto || '';
      this.clienteCorreoNotif = actualizada.cliente?.email || this.clienteCorreoNotif || '';
      this.clienteTelefonoNotif = actualizada.cliente?.telefono || this.clienteTelefonoNotif || '+56900000000';
      this.reposiciones.set([]);
      this.ordenes.update((list) => list.map((o) => (o.idOrdenTrabajo === actualizada.idOrdenTrabajo ? actualizada : o)));
      this.vista.set('atencion');
      this.notificaciones.exito(`Atención iniciada para OT #${actualizada.idOrdenTrabajo}.`);
    } catch (err) {
      this.notificaciones.error(mensajeDeError(err, 'iniciar atención'));
    } finally {
      this.procesando.set(false);
    }
  }

  seleccionarOtRepuestos(idOrden: number): void {
    const ot = this.ordenesEnEjecucion().find((o) => o.idOrdenTrabajo === idOrden) ?? null;
    this.otRepuestosId.set(ot ? ot.idOrdenTrabajo : null);
    if (ot) {
      this.ordenActiva.set(ot);
      this.observacionesCierre = ot.observaciones || '';
      this.clienteNombreNotif = ot.cliente?.nombreCompleto || '';
      this.clienteCorreoNotif = ot.cliente?.email || this.clienteCorreoNotif || '';
      this.clienteTelefonoNotif = ot.cliente?.telefono || this.clienteTelefonoNotif || '+56900000000';
    }
  }

  agregarReposicion(r: Repuesto): void {
    const ot = this.ordenRepuestosSeleccionada();
    if (!ot) {
      this.notificaciones.error('Debes iniciar una atención (OT en ejecución) para enlazar repuestos al centro de costos.');
      return;
    }
    const precioConIva = this.conIva(r.precioUnitario);
    const existente = this.reposiciones().find((i) => i.repuesto.idRepuesto === r.idRepuesto);
    if (existente && r.stockDisponible > 0 && existente.cantidad >= r.stockDisponible) {
      this.notificaciones.error(`Stock máximo disponible alcanzado para ${r.nombre} (${r.stockDisponible}).`);
      return;
    }
    this.reposiciones.update((list) => {
      const idx = list.findIndex((i) => i.repuesto.idRepuesto === r.idRepuesto);
      if (idx >= 0) {
        return list.map((i, k) => (k === idx ? { ...i, cantidad: i.cantidad + 1 } : i));
      }
      return [...list, { repuesto: r, cantidad: 1, precioConIva }];
    });
    this.notificaciones.exito(`Reposición agregada a OT #${ot.idOrdenTrabajo}: ${r.nombre}.`);
  }

  agregarReserva(r: Repuesto): void {
    const ot = this.ordenRepuestosSeleccionada();
    if (!ot) {
      this.notificaciones.error('Debes iniciar una atención (OT en ejecución) para enlazar repuestos al centro de costos.');
      return;
    }
    const precioConIva = this.conIva(r.precioUnitario);
    this.reservas.update((list) => {
      const idx = list.findIndex((i) => i.repuesto.idRepuesto === r.idRepuesto);
      if (idx >= 0) {
        return list.map((i, k) => (k === idx ? { ...i, cantidad: i.cantidad + 1 } : i));
      }
      return [...list, { repuesto: r, cantidad: 1, precioConIva }];
    });
    this.notificaciones.exito(`Repuesto reservado para OT #${ot.idOrdenTrabajo}: ${r.nombre} ($${precioConIva.toLocaleString('es-CL')} IVA incl.).`);
  }

  cambiarCantidadReposicion(idRepuesto: number, delta: number): void {
    this.reposiciones.update((list) =>
      list
        .map((item) => {
          if (item.repuesto.idRepuesto !== idRepuesto) return item;
          const next = item.cantidad + delta;
          if (delta > 0 && item.repuesto.stockDisponible > 0 && next > item.repuesto.stockDisponible) {
            this.notificaciones.error(`Stock máximo disponible: ${item.repuesto.stockDisponible}.`);
            return item;
          }
          return { ...item, cantidad: next };
        })
        .filter((item) => item.cantidad > 0),
    );
  }

  quitarReposicion(idRepuesto: number): void {
    this.reposiciones.update((list) => list.filter((item) => item.repuesto.idRepuesto !== idRepuesto));
  }

  cambiarCantidadReserva(idRepuesto: number, delta: number): void {
    this.reservas.update((list) =>
      list
        .map((item) => (item.repuesto.idRepuesto === idRepuesto ? { ...item, cantidad: item.cantidad + delta } : item))
        .filter((item) => item.cantidad > 0),
    );
  }

  quitarReserva(idRepuesto: number): void {
    this.reservas.update((list) => list.filter((item) => item.repuesto.idRepuesto !== idRepuesto));
  }

  async enviarPresupuestoReserva(): Promise<void> {
    const ot = this.ordenRepuestosSeleccionada();
    const nombreCliente = (this.clienteNombreNotif.trim() || ot?.cliente?.nombreCompleto || '').trim();
    if (!ot) {
      this.notificaciones.error('Debes tener una OT en ejecución para enviar el presupuesto.');
      return;
    }
    if (this.reservas().length === 0 || !this.clienteCorreoNotif.trim() || !nombreCliente) {
      this.notificaciones.error('Ingresa el nombre y correo del cliente, y al menos un repuesto en reserva.');
      return;
    }

    this.procesando.set(true);
    const fmt = (n: number) => `$${n.toLocaleString('es-CL')}`;
    const total = this.totalReservaConIva();
    const neto = Math.round(total / 1.19);
    const iva = total - neto;

    try {
      await firstValueFrom(
        this.http.post(`${environment.bffUrl}/api/v1/public/notificaciones/email`, {
          emailTo: this.clienteCorreoNotif.trim(),
          subject: `DigitalFix — Presupuesto de Repuestos Reservados (OT #${ot.idOrdenTrabajo})`,
          templateName: 'purchase-invoice',
          workOrderId: ot.idOrdenTrabajo,
          clientName: nombreCliente.toUpperCase(),
          templateAttributes: {
            invoiceNumber: `PRES-${ot.idOrdenTrabajo}`,
            orderId: `OT-${ot.idOrdenTrabajo} (Reserva futura atención)`,
            orderDate: new Date().toLocaleDateString('es-CL'),
            clientRut: ot.cliente.rut,
            clientEmail: this.clienteCorreoNotif.trim(),
            clientPhone: this.clienteTelefonoNotif,
            serviceAddress: 'Presupuesto para próxima visita técnica',
            notes: 'Valores con IVA incluido correspondientes a reserva de repuestos para futura atención.',
            lines: this.reservas().map((r) => ({
              code: r.repuesto.codigo,
              name: `${r.repuesto.nombre} (Reserva)`,
              quantity: r.cantidad,
              unitPriceFormatted: fmt(r.precioConIva),
              subtotalFormatted: fmt(r.precioConIva * r.cantidad),
            })),
            subtotalFormatted: fmt(neto),
            ivaFormatted: fmt(iva),
            totalFormatted: fmt(total),
          },
        }),
      );
      this.notificaciones.exito(`Presupuesto con IVA incluido enviado a ${this.clienteCorreoNotif.trim()}.`);
    } catch (err) {
      this.notificaciones.error(mensajeDeError(err, 'enviar presupuesto de reserva'));
    } finally {
      this.procesando.set(false);
    }
  }

  async cerrarAtencion(): Promise<void> {
    const ot = this.ordenActiva();
    if (!ot) return;

    this.procesando.set(true);
    try {
      const obs = [
        this.observacionesCierre.trim(),
        this.reposiciones().length > 0
          ? `Reposición utilizada (IVA incl.): ${this.reposiciones()
              .map((r) => `${r.cantidad}x ${r.repuesto.nombre} ($${(r.precioConIva * r.cantidad).toLocaleString('es-CL')})`)
              .join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      if (obs) {
        await firstValueFrom(this.servicioOrdenes.actualizarObservaciones(ot.idOrdenTrabajo, { observaciones: obs }));
      }
      const cerrada = await firstValueFrom(this.servicioOrdenes.cambiarEstado(ot.idOrdenTrabajo, 'CERRADA'));

      if (this.reposiciones().length > 0 && this.clienteCorreoNotif.trim()) {
        const fmt = (n: number) => `$${n.toLocaleString('es-CL')}`;
        const total = this.totalReposicionConIva();
        const neto = Math.round(total / 1.19);
        const iva = total - neto;
        await firstValueFrom(
          this.http.post(`${environment.bffUrl}/api/v1/public/notificaciones/email`, {
            emailTo: this.clienteCorreoNotif.trim(),
            subject: `DigitalFix — Diferencia facturada por reposición (OT #${ot.idOrdenTrabajo})`,
            templateName: 'purchase-invoice',
            workOrderId: ot.idOrdenTrabajo,
            clientName: ot.cliente.nombreCompleto,
            templateAttributes: {
              invoiceNumber: `DIF-${ot.idOrdenTrabajo}`,
              orderId: `OT-${ot.idOrdenTrabajo} (Cierre y reposición)`,
              orderDate: new Date().toLocaleDateString('es-CL'),
              clientRut: ot.cliente.rut,
              clientEmail: this.clienteCorreoNotif.trim(),
              clientPhone: this.clienteTelefonoNotif,
              serviceAddress: 'Atención finalizada en terreno',
              notes: `Diferencia facturada al finalizar la atención. ${this.observacionesCierre.trim()}`,
              lines: this.reposiciones().map((r) => ({
                code: r.repuesto.codigo,
                name: `${r.repuesto.nombre} (Reposición)`,
                quantity: r.cantidad,
                unitPriceFormatted: fmt(r.precioConIva),
                subtotalFormatted: fmt(r.precioConIva * r.cantidad),
              })),
              subtotalFormatted: fmt(neto),
              ivaFormatted: fmt(iva),
              totalFormatted: fmt(total),
            },
          }),
        );
      }

      this.ordenes.update((list) => list.map((o) => (o.idOrdenTrabajo === cerrada.idOrdenTrabajo ? cerrada : o)));
      this.ordenActiva.set(null);
      this.reposiciones.set([]);
      this.vista.set('ordenes');
      this.notificaciones.exito(`OT #${cerrada.idOrdenTrabajo} cerrada correctamente.`);
    } catch (err) {
      this.notificaciones.error(mensajeDeError(err, 'cerrar atención'));
    } finally {
      this.procesando.set(false);
    }
  }

  async crearSolicitudDerivada(): Promise<void> {
    const ot = this.ordenActiva();
    if (!ot || !this.derivadaIdServicio || !this.clienteCorreoNotif.trim()) {
      this.notificaciones.error('Completa el correo del cliente y el servicio a agendar.');
      return;
    }

    this.procesando.set(true);
    try {
      const creada = await firstValueFrom(
        this.http.post<{ idOrdenTrabajo?: number }>(`${environment.bffUrl}/api/v1/public/ordenes-trabajo`, {
          codigoPedido: `DER-${ot.idOrdenTrabajo}`,
          cliente: {
            rut: ot.cliente.rut,
            nombre: ot.cliente.nombreCompleto.toUpperCase(),
            telefono: this.clienteTelefonoNotif,
            email: this.clienteCorreoNotif.trim(),
          },
          direccion: {
            idComuna: 1,
            calle: 'Dirección registrada en cliente',
            numero: 'S/N',
            detalle: null,
            referencia: null,
            codigoPostal: null,
          },
          servicios: [this.derivadaIdServicio],
          repuestos: this.reservas().map((r) => ({
            idRepuesto: r.repuesto.idRepuesto,
            codigo: r.repuesto.codigo,
            nombre: r.repuesto.nombre,
            cantidad: r.cantidad,
          })),
          horarioPreferido: `Agendado para ${this.derivadaFecha}`,
          notas: `Solicitud derivada de OT #${ot.idOrdenTrabajo}. ${this.derivadaNotas.trim()}`.trim(),
        }),
      );

      const srv = this.servicios().find((s) => s.idServicio === this.derivadaIdServicio);
      const precioSrvIva = srv ? this.conIva(srv.tarifa) : 0;
      const totalConIva = precioSrvIva + this.totalReservaConIva();
      const neto = Math.round(totalConIva / 1.19);
      const iva = totalConIva - neto;
      const fmt = (n: number) => `$${n.toLocaleString('es-CL')}`;

      const lineas = [
        ...(srv
          ? [
              {
                code: srv.codigo,
                name: `${srv.nombre} (Agendado ${this.derivadaFecha})`,
                quantity: 1,
                unitPriceFormatted: fmt(precioSrvIva),
                subtotalFormatted: fmt(precioSrvIva),
              },
            ]
          : []),
        ...this.reservas().map((r) => ({
          code: r.repuesto.codigo,
          name: `${r.repuesto.nombre} (Reserva)`,
          quantity: r.cantidad,
          unitPriceFormatted: fmt(r.precioConIva),
          subtotalFormatted: fmt(r.precioConIva * r.cantidad),
        })),
      ];

      await firstValueFrom(
        this.http.post(`${environment.bffUrl}/api/v1/public/notificaciones/email`, {
          emailTo: this.clienteCorreoNotif.trim(),
          subject: `DigitalFix — Agendamiento OT #${creada?.idOrdenTrabajo ?? ''} para ${this.derivadaFecha}`,
          templateName: 'purchase-invoice',
          workOrderId: creada?.idOrdenTrabajo ?? ot.idOrdenTrabajo,
          clientName: ot.cliente.nombreCompleto,
          templateAttributes: {
            invoiceNumber: `AG-${creada?.idOrdenTrabajo ?? ot.idOrdenTrabajo}`,
            orderId: `OT-${creada?.idOrdenTrabajo ?? ''} (Derivada de OT #${ot.idOrdenTrabajo})`,
            orderDate: this.derivadaFecha,
            clientRut: ot.cliente.rut,
            clientEmail: this.clienteCorreoNotif.trim(),
            clientPhone: this.clienteTelefonoNotif,
            serviceAddress: `Visita programada para el ${this.derivadaFecha}`,
            notes: this.derivadaNotas.trim() || 'Continuidad de trabajo técnico en terreno (valores con IVA incluido).',
            lines: lineas,
            subtotalFormatted: fmt(neto),
            ivaFormatted: fmt(iva),
            totalFormatted: fmt(totalConIva),
          },
        }),
      );

      this.notificaciones.exito(`Nueva OT #${creada?.idOrdenTrabajo ?? ''} agendada para ${this.derivadaFecha} y notificada al cliente.`);
      this.derivadaNotas = '';
      this.cargarDatos();
    } catch (err) {
      this.notificaciones.error(mensajeDeError(err, 'agendar solicitud derivada'));
    } finally {
      this.procesando.set(false);
    }
  }
}

