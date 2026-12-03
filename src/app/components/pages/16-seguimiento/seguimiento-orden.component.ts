import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '@config/environment';
import { mensajeDeError } from '@utils/mensaje-error';

interface HitoSeguimiento {
  estado: string;
  etiqueta: string;
  descripcion: string;
  completado: boolean;
  actual: boolean;
}

interface SeguimientoOrden {
  idOrdenTrabajo: number;
  codigoSeguimiento: string;
  estado: string;
  estadoEtiqueta: string;
  fechaIngreso: string;
  fechaActualizacionEstado: string;
  fechaCierre: string | null;
  cuadrilla: string | null;
  cuadrillaEstado: string | null;
  clienteNombre: string | null;
  clienteRut: string | null;
  clienteEmail: string | null;
  clienteTelefono: string | null;
  direccion: string | null;
  hitos: HitoSeguimiento[];
  totalManoObra: number;
}

@Component({
  standalone: true,
  selector: 'app-seguimiento-orden',
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './seguimiento-orden.component.html',
  styleUrl: './seguimiento-orden.component.css',
})
export class SeguimientoOrdenComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private eventSource: EventSource | null = null;
  private token = '';

  readonly cargando = signal(true);
  readonly procesando = signal(false);
  readonly error = signal('');
  readonly aviso = signal('');
  readonly enVivo = signal(false);
  readonly editando = signal(false);
  readonly orden = signal<SeguimientoOrden | null>(null);

  emailContacto = '';
  telefonoContacto = '';
  direccionContacto = '';

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    if (!this.token) {
      this.error.set('Link de seguimiento inválido.');
      this.cargando.set(false);
      return;
    }

    this.http
      .get<SeguimientoOrden>(`${environment.bffUrl}/api/v1/public/ordenes-trabajo/seguimiento/${encodeURIComponent(this.token)}`)
      .subscribe({
        next: (data) => {
          this.aplicarOrden(data);
          this.cargando.set(false);
          this.conectarStream(this.token);
        },
        error: () => {
          this.error.set('No encontramos una orden de trabajo asociada a este enlace.');
          this.cargando.set(false);
        },
      });
  }

  ngOnDestroy(): void {
    this.eventSource?.close();
    this.eventSource = null;
  }

  puedeEditarOCancelar(): boolean {
    const estado = this.orden()?.estado;
    return !!estado && estado !== 'CERRADA' && estado !== 'CANCELADA';
  }

  abrirEdicion(): void {
    const ot = this.orden();
    if (!ot) return;
    this.emailContacto = ot.clienteEmail ?? '';
    this.telefonoContacto = ot.clienteTelefono ?? '';
    this.direccionContacto = ot.direccion ?? '';
    this.aviso.set('');
    this.editando.set(!this.editando());
  }

  guardarContacto(): void {
    if (!this.token) return;
    this.procesando.set(true);
    this.aviso.set('');
    this.http
      .put<SeguimientoOrden>(
        `${environment.bffUrl}/api/v1/public/ordenes-trabajo/seguimiento/${encodeURIComponent(this.token)}`,
        {
          emailCliente: this.emailContacto.trim() || undefined,
          telefonoCliente: this.telefonoContacto.trim() || undefined,
          direccionTexto: this.direccionContacto.trim() || undefined,
        },
      )
      .subscribe({
        next: (data) => {
          this.aplicarOrden(data);
          this.editando.set(false);
          this.procesando.set(false);
          this.aviso.set('Datos de contacto / dirección actualizados correctamente.');
        },
        error: (err) => {
          this.procesando.set(false);
          this.aviso.set(mensajeDeError(err, 'actualizar los datos de contacto'));
        },
      });
  }

  cancelarOrden(): void {
    if (!this.token) return;
    if (typeof window !== 'undefined' && !window.confirm(`¿Confirmas que deseas cancelar la Orden #${this.orden()?.idOrdenTrabajo}?`)) {
      return;
    }
    this.procesando.set(true);
    this.aviso.set('');
    this.http
      .post<SeguimientoOrden>(
        `${environment.bffUrl}/api/v1/public/ordenes-trabajo/seguimiento/${encodeURIComponent(this.token)}/cancelar`,
        {},
      )
      .subscribe({
        next: (data) => {
          this.aplicarOrden(data);
          this.editando.set(false);
          this.procesando.set(false);
          this.aviso.set('La orden fue cancelada.');
        },
        error: (err) => {
          this.procesando.set(false);
          this.aviso.set(mensajeDeError(err, 'cancelar la orden'));
        },
      });
  }

  private aplicarOrden(data: SeguimientoOrden): void {
    this.orden.set(data);
    this.emailContacto = data.clienteEmail ?? '';
    this.telefonoContacto = data.clienteTelefono ?? '';
    this.direccionContacto = data.direccion ?? '';
  }

  private conectarStream(token: string): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    const url = `${environment.bffUrl}/api/v1/public/ordenes-trabajo/seguimiento/${encodeURIComponent(token)}/stream`;
    this.eventSource = new EventSource(url);
    this.eventSource.addEventListener('estado', (evt: MessageEvent) => {
      try {
        const data = JSON.parse(evt.data) as SeguimientoOrden;
        this.aplicarOrden(data);
        this.enVivo.set(true);
      } catch {
        // Ignorar payload malformado
      }
    });
    this.eventSource.onopen = () => this.enVivo.set(true);
    this.eventSource.onerror = () => this.enVivo.set(false);
  }
}
