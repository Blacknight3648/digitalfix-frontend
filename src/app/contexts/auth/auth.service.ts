import { Injectable, inject, signal } from '@angular/core';
import { HttpBackend, HttpClient, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { MsalService } from '@azure/msal-angular';
import { firstValueFrom } from 'rxjs';
import { APP_ROLES, AppRole, AppUser } from '@models/user.model';
import { UserSession } from '@remote/dto/user.dto';
import { clearMsalTemporaryState } from './auth-startup';
import { environment } from '@config/environment';

const DEFAULT_ROLE: AppRole = 'CLIENTE';
const LOGIN_SCOPES = environment.azure.protectedResourceScopes;
const LOGOUT_NOTIFY_TIMEOUT_MS = 3000;
const SESSION_ATTEMPTS = 5;
const SESSION_RETRY_DELAY_MS = 2000;
const CLIENT_JWT_STORAGE_KEY = 'digitalfix_client_jwt';
// Si guardas claves propias en storage, agrégalas aquí para limpiarlas sin borrar otras cosas.
const CUSTOM_STORAGE_KEYS: readonly string[] = [
  CLIENT_JWT_STORAGE_KEY,
];

export interface ClientJwtSession {
  accessToken: string;
  refreshToken?: string;
  user: {
    id?: number;
    name: string;
    email: string;
    role?: AppRole;
  };
}

interface MonolithLoginResponse {
  accessToken: string;
  refreshToken?: string;
  email?: string;
  usuario?: {
    nombreCompleto?: string;
    nombre?: string;
    email?: string;
    rol?: string;
  };
}

export const backendCaido = signal<boolean>(false);

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly msalService = inject(MsalService, { optional: true });
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly plainHttp = new HttpClient(inject(HttpBackend));
  private sessionRequest: Promise<void> | null = null;
  private forceNextTokenRefresh = false;

  readonly currentUser = signal<AppUser | null>(null);

  // Marca que el próximo pedido de token tras un login debe pedir uno fresco.
  markFreshTokenNeeded(): void {
    this.forceNextTokenRefresh = true;
  }

  syncFromActiveAccount(): void {
    const account = this.msalService?.instance.getActiveAccount();
    if (!account) {
      this.currentUser.set(null);
      return;
    }

    const current = this.currentUser();
    if (current?.email === account.username) {
      return;
    }
    const claimedRole = this.resolveRole(this.claimRoles(account.idTokenClaims));
    this.currentUser.set({
      name: account.name ?? account.username,
      email: account.username,
      role: claimedRole,
      assignedRole: claimedRole,
      scopes: [],
    });
  }

  loadSession(): Promise<void> {
    this.syncFromActiveAccount();
    this.sessionRequest ??= this.fetchSession()
      .then((session) => {
        backendCaido.set(false);
        const user = this.currentUser();
        if (user) {
          const assignedRole = this.resolveRole(session.roles, user.assignedRole);
          this.currentUser.set({ ...user, role: assignedRole, assignedRole, scopes: session.scopes });
        }
        if (session.roles.length === 0) {
          this.sessionRequest = null;
        }
      })
      .catch(async (err) => {
        const status = (err as { status?: number })?.status;
        console.warn('[Auth] No se pudo obtener la sesión desde ms-login:', err);

        if (!status || status === 0 || status >= 500) {
          backendCaido.set(true);
          this.sessionRequest = null;
        } else {
          backendCaido.set(false);
          await this.clearLocalSession();
        }
      });
    return this.sessionRequest;
  }

  reintentarConexion(): Promise<void> {
    backendCaido.set(false);
    this.sessionRequest = null;
    return this.loadSession();
  }

  private async fetchSession(): Promise<UserSession> {
    let lastError: unknown = null;
    let refreshedAfter401 = false;

    // Si venimos de un login nuevo, forzamos un token fresco una sola vez
    // antes de consultar /api/v1/login/me.
    if (this.forceNextTokenRefresh) {
      this.forceNextTokenRefresh = false;
      await this.forceTokenRefresh();
    }

    for (let attempt = 1; attempt <= SESSION_ATTEMPTS; attempt++) {
      try {
        const session = await firstValueFrom(
          this.http.get<UserSession>(`${environment.bffUrl}/api/v1/login/me`),
        );
        if (session.roles.length > 0 || attempt === SESSION_ATTEMPTS) {
          return session;
        }
      } catch (err) {
        lastError = err;
        const status = (err as { status?: number })?.status;

        if (status === 401 && !refreshedAfter401 && (await this.forceTokenRefresh())) {
          refreshedAfter401 = true;
          continue;
        }
        if (status === 401 || status === 403) {
          throw err;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, SESSION_RETRY_DELAY_MS));
    }
    throw lastError;
  }

  private async forceTokenRefresh(): Promise<boolean> {
    const msal = this.msalService?.instance;
    const account = msal?.getActiveAccount();
    if (!msal || !account) {
      return false;
    }
    try {
      await msal.acquireTokenSilent({
        account,
        scopes: environment.azure.protectedResourceScopes,
        forceRefresh: true,
      });
      return true;
    } catch (err) {
      console.warn('[Auth] No se pudo renovar el token a la fuerza:', err);
      return false;
    }
  }

  private limpiarAlmacenamiento(): void {
    if (typeof window === 'undefined') {
      return;
    }
    for (const key of CUSTOM_STORAGE_KEYS) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  }

  async clearLocalSession(): Promise<void> {
    this.currentUser.set(null);
    this.sessionRequest = null;
    this.forceNextTokenRefresh = false;
    this.limpiarAlmacenamiento();

    const msal = this.msalService?.instance;
    if (!msal) {
      return;
    }
    msal.setActiveAccount(null);
    await msal.clearCache();
    clearMsalTemporaryState();
  }

  async login(loginHint?: string): Promise<void> {
    await this.clearLocalSession();
    await this.msalService?.instance.loginRedirect({
      scopes: LOGIN_SCOPES,
      loginHint,
      prompt: 'select_account',
    });
  }

  getClientSession(): ClientJwtSession | null {
    if (typeof window === 'undefined') {
      return null;
    }
    try {
      const raw = localStorage.getItem(CLIENT_JWT_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as ClientJwtSession) : null;
    } catch {
      return null;
    }
  }

  getClientToken(): string | null {
    return this.getClientSession()?.accessToken ?? null;
  }

  isClientAuthenticated(): boolean {
    return !!this.getClientToken();
  }

  restoreClientSession(): boolean {
    const session = this.getClientSession();
    if (!session) {
      return false;
    }
    const role: AppRole = session.user.role ?? 'CLIENTE';
    const id = session.user.id ?? this.extractUserIdFromJwt(session.accessToken);
    this.currentUser.set({
      id,
      name: session.user.name,
      email: session.user.email,
      role,
      assignedRole: role,
      scopes: [],
    });
    return true;
  }

  private extractUserIdFromJwt(token: string): number | undefined {
    try {
      const part = token.split('.')[1];
      if (!part) return undefined;
      const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
      return typeof json.userId === 'number' ? json.userId : undefined;
    } catch {
      return undefined;
    }
  }

  async loginTechnicianWithJwt(email: string, password: string): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    const res = await firstValueFrom(
      this.plainHttp.post<MonolithLoginResponse>(`${environment.bffUrl}/api/v1/auth/tecnico/login`, {
        email: cleanEmail,
        password,
      }),
    );

    const id = this.extractUserIdFromJwt(res.accessToken);
    const name = res.usuario?.nombreCompleto || res.usuario?.nombre || cleanEmail.split('@')[0] || 'Técnico';
    const resolvedEmail = res.usuario?.email || res.email || cleanEmail;
    const session: ClientJwtSession = {
      accessToken: res.accessToken,
      user: { id, name, email: resolvedEmail, role: 'TECNICO' },
    };

    localStorage.setItem(CLIENT_JWT_STORAGE_KEY, JSON.stringify(session));
    this.currentUser.set({
      id,
      name,
      email: resolvedEmail,
      role: 'TECNICO',
      assignedRole: 'TECNICO',
      scopes: [],
    });
  }

  async setTechnicianPassword(token: string, password: string): Promise<void> {
    const res = await firstValueFrom(
      this.plainHttp.post<MonolithLoginResponse>(`${environment.bffUrl}/api/v1/auth/tecnico/establecer-clave`, {
        token,
        password,
      }),
    );

    const id = this.extractUserIdFromJwt(res.accessToken);
    const name = res.usuario?.nombreCompleto || res.usuario?.nombre || 'Técnico';
    const resolvedEmail = res.usuario?.email || res.email || '';
    const session: ClientJwtSession = {
      accessToken: res.accessToken,
      user: { id, name, email: resolvedEmail, role: 'TECNICO' },
    };

    localStorage.setItem(CLIENT_JWT_STORAGE_KEY, JSON.stringify(session));
    this.currentUser.set({
      id,
      name,
      email: resolvedEmail,
      role: 'TECNICO',
      assignedRole: 'TECNICO',
      scopes: [],
    });
  }

  async loginClientWithJwt(email: string, password: string): Promise<void> {
    const cleanEmail = email.trim();
    const res = await firstValueFrom(
      this.plainHttp.post<MonolithLoginResponse>(`${environment.bffUrl}/api/v1/auth/login`, {
        email: cleanEmail,
        password,
      }),
    );

    const name = res.usuario?.nombreCompleto || res.usuario?.nombre || cleanEmail.split('@')[0] || 'Cliente';
    const resolvedEmail = res.usuario?.email || res.email || cleanEmail;
    const session: ClientJwtSession = {
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
      user: { name, email: resolvedEmail },
    };

    localStorage.setItem(CLIENT_JWT_STORAGE_KEY, JSON.stringify(session));
    this.currentUser.set({
      name,
      email: resolvedEmail,
      role: 'CLIENTE',
      assignedRole: 'CLIENTE',
      scopes: [],
    });
  }

  loginClientDemo(email = 'cliente@digitalfix.cl'): void {
    const cleanEmail = email.trim() || 'cliente@digitalfix.cl';
    const session: ClientJwtSession = {
      accessToken: 'demo-client-jwt-token',
      user: { name: 'Cliente DigitalFix', email: cleanEmail },
    };
    localStorage.setItem(CLIENT_JWT_STORAGE_KEY, JSON.stringify(session));
    this.currentUser.set({
      name: session.user.name,
      email: session.user.email,
      role: 'CLIENTE',
      assignedRole: 'CLIENTE',
      scopes: [],
    });
  }

  async logout(): Promise<void> {
    const wasClientJwt = this.isClientAuthenticated() && !this.msalService?.instance.getActiveAccount();
    const msal = this.msalService?.instance;
    const account = msal?.getActiveAccount() ?? null;
    this.currentUser.set(null);
    this.sessionRequest = null;
    this.forceNextTokenRefresh = false;

    if (wasClientJwt) {
      this.limpiarAlmacenamiento();
      await this.router.navigateByUrl('/', { replaceUrl: true });
      return;
    }

    await this.notifyBackendLogout();
    this.limpiarAlmacenamiento();
    msal?.setActiveAccount(null);
    await msal?.clearCache();
    clearMsalTemporaryState();
    await msal?.logoutRedirect({
      account,
      postLogoutRedirectUri: environment.azure.postLogoutRedirectUri,
    });
  }

  private async notifyBackendLogout(): Promise<void> {
    const msal = this.msalService?.instance;
    const account = msal?.getActiveAccount();
    if (!msal || !account) {
      return;
    }
    const sendLogout = async () => {
      const { accessToken } = await msal.acquireTokenSilent({
        account,
        scopes: environment.azure.protectedResourceScopes,
      });
      await firstValueFrom(
        this.plainHttp.post(`${environment.bffUrl}/api/v1/login/logout`, null, {
          headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
        }),
      );
    };
    const giveUp = new Promise<void>((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), LOGOUT_NOTIFY_TIMEOUT_MS),
    );
    try {
      await Promise.race([sendLogout(), giveUp]);
    } catch (err) {
      console.warn('[Auth] No se pudo registrar el logout en el backend:', err);
    }
  }

  private claimRoles(claims: unknown): string[] {
    return (claims as { roles?: string[] } | undefined)?.roles ?? [];
  }

  private resolveRole(roles: string[], fallback: AppRole = DEFAULT_ROLE): AppRole {
    const upper = roles.map((role) => role.toUpperCase());
    return APP_ROLES.find((role) => upper.includes(role)) ?? fallback;
  }
}