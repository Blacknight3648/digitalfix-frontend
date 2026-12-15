import { Injectable, inject, mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { HTTP_INTERCEPTORS, HttpEvent, HttpHandler, HttpRequest } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  MSAL_INSTANCE,
  MSAL_INTERCEPTOR_CONFIG,
  MsalInterceptor,
  MsalService,
  MsalBroadcastService,
} from '@azure/msal-angular';

import { appConfig } from './app/app.config';
import { msalInstanceFactory, msalInterceptorConfigFactory } from '@contexts/auth/msal.config';
import { AUTH_REDIRECT_ERROR, prepareAuth } from '@contexts/auth/auth-startup';
import { AuthService } from '@contexts/auth/auth.service';
import { ClientJwtInterceptor } from '@contexts/auth/client-jwt.interceptor';
import { SessionExpiredInterceptor } from '@contexts/auth/session-expired.interceptor';
import { App } from './app/app';
import { environment } from './app/config/environment';

@Injectable()
class LocalJwtAwareMsalInterceptor extends MsalInterceptor {
  private readonly localAuthService = inject(AuthService);

  override intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    // Técnicos y clientes (JWT propio HS256) siguen yendo al BFF por Caddy: el
    // Authorizer JWT de API Gateway solo acepta tokens de Microsoft Entra ID.
    if (this.localAuthService.getClientToken()) {
      return next.handle(req);
    }
    // Usuarios de Microsoft: la llamada al BFF se enruta por AWS API Gateway.
    const gateway = environment.apiGatewayUrl;
    const bffApi = `${environment.bffUrl}/api/`;
    if (gateway && req.url.startsWith(bffApi)) {
      req = req.clone({ url: `${gateway}/api/${req.url.slice(bffApi.length)}` });
    }
    return super.intercept(req, next);
  }
}

/**
 * EL ARRANQUE DE LA APLICACIÓN (Bootstrap)
 * La configuración común (rutas, locale es-CL, HTTP, inyección de puertos) vive
 * en app.config.ts y la comparte el servidor SSR; aquí solo se agregan los
 * proveedores de MSAL, que existen únicamente en el navegador.
 *
 * La respuesta de Microsoft (#code=...&state=...) se procesa ANTES de arrancar
 * Angular (prepareAuth), así Angular siempre parte con la sesión ya resuelta:
 * con una cuenta activa o limpia, nunca con un login a medias.
 */
/**
 * MSAL v5: cuando acquireTokenSilent no puede usar el refresh token, carga el
 * redirectUri (esta misma app) en un iframe oculto (o en un popup). Esa página
 * NO debe arrancar Angular: tiene que devolverle la respuesta (#code=...) a la
 * ventana principal con broadcastResponseToMainFrame(). Si arranca la app, la
 * ventana principal nunca recibe el código, acquireTokenSilent expira y el
 * interceptor cae a un login interactivo (redirect).
 */
const isAuthChildWindow =
  typeof window !== 'undefined' &&
  (window.parent !== window || !!window.opener) &&
  /(^|[#?&])(code|error)=/.test(`${window.location.hash}${window.location.search}`);

if (isAuthChildWindow) {
  import('@azure/msal-browser/redirect-bridge')
    .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
    .catch((err) =>
      console.error('[MSAL] Error al devolver la respuesta a la ventana principal:', err),
    );
} else {
  startApp();
}

function startApp(): void {
  const msalInstance = msalInstanceFactory();

  prepareAuth(msalInstance)
    .then(({ redirectError }) =>
      bootstrapApplication(
        App,
        mergeApplicationConfig(appConfig, {
          providers: [
            // La misma instancia de MSAL que ya procesó el regreso desde Microsoft
            { provide: MSAL_INSTANCE, useValue: msalInstance },
            { provide: AUTH_REDIRECT_ERROR, useValue: redirectError },

            // Registra el mapa de rutas para que el interceptor sepa a qué API adjuntar el token
            { provide: MSAL_INTERCEPTOR_CONFIG, useFactory: msalInterceptorConfigFactory },

            // Activa los interceptores HTTP: ClientJwtInterceptor adjunta el Bearer token
            // de clientes JWT, MSAL el de Microsoft y SessionExpiredInterceptor maneja 401.
            { provide: HTTP_INTERCEPTORS, useClass: ClientJwtInterceptor, multi: true },
            { provide: HTTP_INTERCEPTORS, useClass: LocalJwtAwareMsalInterceptor, multi: true },
            { provide: HTTP_INTERCEPTORS, useClass: SessionExpiredInterceptor, multi: true },

            MsalService,
            MsalBroadcastService,
          ],
        }),
      ).then((appRef) => {
        return appRef;
      }),
    )
    .catch((err) => console.error('Error al iniciar la aplicación:', err));
}
