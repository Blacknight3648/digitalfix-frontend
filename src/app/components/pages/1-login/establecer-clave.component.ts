import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '@contexts/auth/auth.service';
import { ocultarPantallaCarga } from '@config/pantalla-carga';

@Component({
  standalone: true,
  selector: 'app-establecer-clave',
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f4f7fb;padding:16px;">
      <div style="width:100%;max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px;box-shadow:0 12px 30px rgba(15,23,42,.08);">
        <span style="font-size:11px;font-weight:700;color:#005187;letter-spacing:.06em;">DIGITALFIX · PORTAL TÉCNICOS</span>
        <h1 style="margin:6px 0 4px;font-size:20px;color:#0f172a;">Configura tu contraseña</h1>
        <p style="margin:0 0 18px;font-size:13px;color:#64748b;">
          Crea una contraseña personal de al menos 6 caracteres para ingresar sin Entra ID.
        </p>

        @if (error()) {
          <div style="padding:10px 12px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:12px;margin-bottom:12px;">
            {{ error() }}
          </div>
        }

        <form (ngSubmit)="guardar()" style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <label style="display:block;font-size:12px;font-weight:600;color:#334155;margin-bottom:4px;">Nueva contraseña *</label>
            <input type="password" name="password" [(ngModel)]="password" minlength="6" required
              style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;color:#334155;margin-bottom:4px;">Confirmar contraseña *</label>
            <input type="password" name="confirmPassword" [(ngModel)]="confirmPassword" minlength="6" required
              style="width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <button type="submit" [disabled]="loading()"
            style="padding:10px 14px;border:none;border-radius:8px;background:#0056fb;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">
            {{ loading() ? 'Guardando...' : 'Guardar contraseña e ingresar' }}
          </button>
        </form>

        <div style="margin-top:14px;text-align:center;">
          <a routerLink="/login" style="font-size:12px;color:#64748b;text-decoration:none;">Volver al ingreso</a>
        </div>
      </div>
    </div>
  `,
})
export class EstablecerClaveComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);

  token = '';
  password = '';
  confirmPassword = '';
  readonly loading = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    if (!this.token) {
      this.error.set('El enlace no contiene un token válido.');
    }
    ocultarPantallaCarga();
  }

  guardar(): void {
    this.error.set('');
    if (!this.token) {
      this.error.set('Falta el token de activación.');
      return;
    }
    if (this.password.length < 6) {
      this.error.set('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (this.password !== this.confirmPassword) {
      this.error.set('Las contraseñas no coinciden.');
      return;
    }

    this.loading.set(true);
    this.authService
      .setTechnicianPassword(this.token, this.password)
      .then(() => this.router.navigateByUrl('/tecnico', { replaceUrl: true }))
      .catch((err: { error?: { message?: string } }) => {
        this.error.set(err?.error?.message || 'No se pudo configurar la contraseña. El enlace puede haber expirado.');
      })
      .finally(() => this.loading.set(false));
  }
}

