import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { ServicioCuadrillas } from '@remote/service/ordenes-trabajo/servicio-cuadrillas.service';
import { ServicioUsuarios } from '@remote/service/usuarios/servicio-usuarios.service';
import { CuadrillaResumen } from '@remote/dto/orden-trabajo.dto';
import { RolSistema, UsuarioSistema } from '@remote/dto/usuario-admin.dto';
import { NotificacionesService } from '@components/ui/notificaciones/notificaciones.service';
import { mensajeDeError } from '@utils/mensaje-error';

@Component({
  standalone: true,
  selector: 'app-cuadrillas',
  imports: [CommonModule, FormsModule],
  templateUrl: './cuadrillas.component.html',
  styleUrl: './cuadrillas.component.css',
})
export class CuadrillasComponent implements OnInit {
  private readonly servicioCuadrillas = inject(ServicioCuadrillas);
  private readonly servicioUsuarios = inject(ServicioUsuarios);
  private readonly notificaciones = inject(NotificacionesService);

  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly modalAbierto = signal(false);
  readonly filtro = signal('');
  readonly error = signal('');
  readonly cuadrillas = signal<CuadrillaResumen[]>([]);
  readonly usuarios = signal<UsuarioSistema[]>([]);
  readonly roles = signal<RolSistema[]>([]);

  // Formulario nueva cuadrilla
  nombreCuadrilla = '';
  idTecnicoLider: number | null = null;
  miembrosSeleccionados = new Set<number>();

  // Selección rápida para agregar miembro a cuadrilla existente
  miembroPorAgregar: Record<number, number | null> = {};

  readonly tecnicosDisponibles = computed(() =>
    this.usuarios().filter(
      (u) => u.estado?.toUpperCase() !== 'INACTIVO' && u.codigoRol?.toUpperCase() === 'TECNICO',
    ),
  );

  readonly cuadrillasFiltradas = computed(() => {
    const q = this.filtro().trim().toLowerCase();
    if (!q) return this.cuadrillas();
    return this.cuadrillas().filter((c) => {
      const nombre = c.nombre.toLowerCase();
      const lider = this.nombreUsuario(c.idTecnicoLider).toLowerCase();
      return nombre.includes(q) || lider.includes(q);
    });
  });

  abrirModal(): void {
    this.error.set('');
    this.modalAbierto.set(true);
  }

  cerrarModal(): void {
    this.modalAbierto.set(false);
  }

  ngOnInit(): void {
    this.cargarTodo();
  }

  cargarTodo(): void {
    this.cargando.set(true);
    this.error.set('');
    forkJoin({
      cuadrillas: this.servicioCuadrillas.listar(),
      usuarios: this.servicioUsuarios.listar(),
      roles: this.servicioUsuarios.listarRoles(),
    }).subscribe({
      next: ({ cuadrillas, usuarios, roles }) => {
        this.cuadrillas.set(cuadrillas);
        this.usuarios.set(usuarios);
        this.roles.set(roles);
        if (!this.idTecnicoLider && this.tecnicosDisponibles().length > 0) {
          this.idTecnicoLider = this.tecnicosDisponibles()[0].id;
        }
        this.cargando.set(false);
      },
      error: (err) => {
        this.error.set(mensajeDeError(err, 'cargar cuadrillas y profesionales'));
        this.cargando.set(false);
      },
    });
  }

  nombreUsuario(id: number): string {
    const u = this.usuarios().find((usr) => usr.id === id);
    return u ? `${u.nombre} ${u.apellido}`.trim().toUpperCase() : `TÉCNICO #${id}`;
  }

  rolUsuario(id: number): string {
    const u = this.usuarios().find((usr) => usr.id === id);
    return u?.nombreRol || u?.codigoRol || 'Colaborador';
  }

  toggleMiembroInicial(idUsuario: number): void {
    if (this.miembrosSeleccionados.has(idUsuario)) {
      this.miembrosSeleccionados.delete(idUsuario);
    } else {
      this.miembrosSeleccionados.add(idUsuario);
    }
  }

  crearCuadrilla(): void {
    if (!this.nombreCuadrilla.trim() || !this.idTecnicoLider) {
      return;
    }
    this.guardando.set(true);
    this.error.set('');
    const miembros = Array.from(new Set([this.idTecnicoLider, ...this.miembrosSeleccionados]));
    this.servicioCuadrillas
      .crear({
        nombre: this.nombreCuadrilla.trim(),
        idTecnicoLider: this.idTecnicoLider,
        miembros,
      })
      .subscribe({
        next: (creada) => {
          this.cuadrillas.update((list) => [creada, ...list]);
          this.nombreCuadrilla = '';
          this.miembrosSeleccionados.clear();
          this.notificaciones.exito(`Cuadrilla "${creada.nombre}" creada.`);
          this.guardando.set(false);
          this.modalAbierto.set(false);
        },
        error: (err) => {
          this.error.set(mensajeDeError(err, 'crear la cuadrilla'));
          this.guardando.set(false);
        },
      });
  }

  disponiblesParaCuadrilla(c: CuadrillaResumen): UsuarioSistema[] {
    const existentes = new Set(c.miembros ?? []);
    return this.tecnicosDisponibles().filter((u) => !existentes.has(u.id));
  }

  agregarMiembro(c: CuadrillaResumen): void {
    const idTecnico = this.miembroPorAgregar[c.idCuadrilla];
    if (!idTecnico) return;
    this.servicioCuadrillas.agregarMiembro(c.idCuadrilla, Number(idTecnico)).subscribe({
      next: (actualizada) => {
        this.cuadrillas.update((list) => list.map((item) => (item.idCuadrilla === c.idCuadrilla ? actualizada : item)));
        this.miembroPorAgregar[c.idCuadrilla] = null;
        this.notificaciones.exito(`Técnico agregado a ${c.nombre}.`);
      },
      error: (err) => this.notificaciones.error(mensajeDeError(err, 'agregar técnico')),
    });
  }

  quitarMiembro(c: CuadrillaResumen, idTecnico: number): void {
    this.servicioCuadrillas.quitarMiembro(c.idCuadrilla, idTecnico).subscribe({
      next: (actualizada) => {
        this.cuadrillas.update((list) => list.map((item) => (item.idCuadrilla === c.idCuadrilla ? actualizada : item)));
        this.notificaciones.exito(`Técnico removido de ${c.nombre}.`);
      },
      error: (err) => this.notificaciones.error(mensajeDeError(err, 'quitar técnico')),
    });
  }

  eliminarCuadrilla(c: CuadrillaResumen): void {
    this.servicioCuadrillas.eliminar(c.idCuadrilla).subscribe({
      next: () => {
        this.cuadrillas.update((list) => list.filter((item) => item.idCuadrilla !== c.idCuadrilla));
        this.notificaciones.exito(`Cuadrilla "${c.nombre}" eliminada.`);
      },
      error: (err) => this.notificaciones.error(mensajeDeError(err, 'eliminar la cuadrilla')),
    });
  }
}

