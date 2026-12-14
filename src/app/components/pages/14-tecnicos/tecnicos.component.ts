import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { forkJoin } from 'rxjs';
import { environment } from '@config/environment';
import { ServicioUsuarios } from '@remote/service/usuarios/servicio-usuarios.service';
import { AreaSistema, EmpresaSistema, RolSistema, UsuarioSistema } from '@remote/dto/usuario-admin.dto';
import { NotificacionesService } from '@components/ui/notificaciones/notificaciones.service';
import { formatearRut, rutValido } from '@utils/formato-chile';
import { mensajeDeError } from '@utils/mensaje-error';

interface TecnicoMeta {
  rut: string;
  especialidad?: string;
}

const TECNICOS_META_KEY = 'digitalfix_tecnicos_meta';

@Component({
  standalone: true,
  selector: 'app-tecnicos',
  imports: [CommonModule, FormsModule],
  templateUrl: './tecnicos.component.html',
  styleUrl: './tecnicos.component.css',
})
export class TecnicosComponent implements OnInit {
  private readonly servicioUsuarios = inject(ServicioUsuarios);
  private readonly notificaciones = inject(NotificacionesService);
  private readonly http = inject(HttpClient);

  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly reenviandoId = signal<number | null>(null);
  readonly modalAbierto = signal(false);
  readonly filtro = signal('');
  readonly error = signal('');
  readonly usuarios = signal<UsuarioSistema[]>([]);
  readonly roles = signal<RolSistema[]>([]);
  readonly empresas = signal<EmpresaSistema[]>([]);
  readonly areas = signal<AreaSistema[]>([]);
  readonly metaPorEmail = signal<Record<string, TecnicoMeta>>(this.cargarMeta());

  // Campos del formulario (sin Entra ID)
  nombreRazonSocial = '';
  run = '';
  telefonoDigitos = '';
  correoOficial = '';
  especialidad = '';

  readonly tecnicos = computed(() =>
    this.usuarios().filter(
      (u) => u.codigoRol?.toUpperCase() === 'TECNICO' && u.estado?.toUpperCase() !== 'INACTIVO',
    ),
  );

  readonly tecnicosFiltrados = computed(() => {
    const q = this.filtro().trim().toLowerCase();
    if (!q) return this.tecnicos();
    return this.tecnicos().filter((t) => {
      const nombre = `${t.nombre} ${t.apellido}`.toLowerCase();
      const email = (t.email || '').toLowerCase();
      const rut = (this.metaPorEmail()[email]?.rut || '').toLowerCase();
      const esp = this.especialidadDe(t.email).toLowerCase();
      return nombre.includes(q) || email.includes(q) || rut.includes(q) || esp.includes(q);
    });
  });

  abrirModal(): void {
    this.error.set('');
    this.modalAbierto.set(true);
  }

  cerrarModal(): void {
    this.modalAbierto.set(false);
  }

  iniciales(t: UsuarioSistema): string {
    const a = (t.nombre || 'T').trim().charAt(0);
    const b = (t.apellido || '').trim().charAt(0);
    return `${a}${b}`.toUpperCase() || 'T';
  }

  get isRunValido(): boolean {
    return rutValido(this.run);
  }

  get isTelefonoValido(): boolean {
    return this.telefonoDigitos.replace(/\D/g, '').length === 8;
  }

  get telefonoCompleto(): string {
    const d = this.telefonoDigitos.replace(/\D/g, '');
    return d.length === 8 ? `+569${d}` : '';
  }

  ngOnInit(): void {
    this.cargarDatos();
  }

  onRunInput(valor: string): void {
    this.run = formatearRut(valor);
  }

  onTelefonoInput(valor: string): void {
    const d = valor.replace(/\D/g, '').slice(0, 8);
    this.telefonoDigitos = d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4)}` : d;
  }

  cargarDatos(): void {
    this.cargando.set(true);
    this.error.set('');
    forkJoin({
      usuarios: this.servicioUsuarios.listar(),
      roles: this.servicioUsuarios.listarRoles(),
      empresas: this.servicioUsuarios.listarEmpresas(),
      areas: this.servicioUsuarios.listarAreas(),
    }).subscribe({
      next: ({ usuarios, roles, empresas, areas }) => {
        this.usuarios.set(usuarios);
        this.roles.set(roles);
        this.empresas.set(empresas);
        this.areas.set(areas);
        this.cargando.set(false);
      },
      error: (err) => {
        this.error.set(mensajeDeError(err, 'cargar técnicos'));
        this.cargando.set(false);
      },
    });
  }

  registrarTecnico(): void {
    this.error.set('');
    if (!this.nombreRazonSocial.trim() || !this.isRunValido || !this.isTelefonoValido || !this.correoOficial.trim()) {
      this.error.set('Completa todos los campos obligatorios con formato válido.');
      return;
    }

    const rolTecnico = this.roles().find((r) => r.codigo.toUpperCase() === 'TECNICO');
    if (!rolTecnico) {
      this.error.set('No se encontró el rol TECNICO en el sistema.');
      return;
    }

    const partes = this.nombreRazonSocial.trim().toUpperCase().split(/\s+/);
    const nombre = partes[0];
    const apellido = partes.length > 1 ? partes.slice(1).join(' ') : 'TÉCNICO';
    const email = this.correoOficial.trim().toLowerCase();

    this.guardando.set(true);
    this.servicioUsuarios
      .crear({
        email,
        nombre,
        apellido,
        telefono: this.telefonoCompleto,
        idArea: this.areas()[0]?.id ?? null,
        idEmpresa: this.empresas()[0]?.id ?? null,
        idRol: rolTecnico.id,
      })
      .subscribe({
        next: (creado) => {
          this.guardarMeta(email, {
            rut: this.run.trim(),
            especialidad: this.especialidad.trim() || undefined,
          });
          this.usuarios.update((list) => [creado, ...list]);
          this.nombreRazonSocial = '';
          this.run = '';
          this.telefonoDigitos = '';
          this.correoOficial = '';
          this.especialidad = '';
          this.notificaciones.exito(`Técnico "${creado.nombre} ${creado.apellido}" registrado para notificaciones.`);
          this.guardando.set(false);
          this.modalAbierto.set(false);
        },
        error: (err) => {
          this.error.set(mensajeDeError(err, 'registrar técnico'));
          this.guardando.set(false);
        },
      });
  }

  darDeBaja(t: UsuarioSistema): void {
    this.servicioUsuarios.darDeBaja(t.id).subscribe({
      next: () => {
        this.usuarios.update((list) => list.filter((u) => u.id !== t.id));
        this.notificaciones.exito(`Técnico ${t.nombre} ${t.apellido} dado de baja.`);
      },
      error: (err) => this.notificaciones.error(mensajeDeError(err, 'dar de baja al técnico')),
    });
  }

  /** Enmascara el RUN en pantalla para proteger datos personales (ej: 12.***.***-9). */
  runEnmascarado(email: string): string {
    const rut = this.metaPorEmail()[email.toLowerCase()]?.rut;
    if (!rut) return 'Registrado';
    const [cuerpo, dv] = rut.split('-');
    if (!dv || cuerpo.length < 4) return '***';
    return `${cuerpo.slice(0, 2)}.***.***-${dv}`;
  }

  especialidadDe(email: string): string {
    return this.metaPorEmail()[email.toLowerCase()]?.especialidad || 'Servicio técnico en terreno';
  }

  reenviarInvitacion(t: UsuarioSistema): void {
    if (!t.email) return;
    this.reenviandoId.set(t.id);
    this.http
      .post(`${environment.bffUrl}/api/v1/auth/tecnico/reenviar-clave`, { email: t.email })
      .subscribe({
        next: () => {
          this.reenviandoId.set(null);
          this.notificaciones.exito(`Correo de activación reenviado a ${t.email}.`);
        },
        error: (err) => {
          this.reenviandoId.set(null);
          this.notificaciones.error(mensajeDeError(err, 'No se pudo reenviar el correo de activación.'));
        },
      });
  }

  private cargarMeta(): Record<string, TecnicoMeta> {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(TECNICOS_META_KEY);
      return raw ? (JSON.parse(raw) as Record<string, TecnicoMeta>) : {};
    } catch {
      return {};
    }
  }

  private guardarMeta(email: string, meta: TecnicoMeta): void {
    const next = { ...this.metaPorEmail(), [email.toLowerCase()]: meta };
    this.metaPorEmail.set(next);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(TECNICOS_META_KEY, JSON.stringify(next));
      } catch {
        // Ignorar si storage no está disponible
      }
    }
  }
}

