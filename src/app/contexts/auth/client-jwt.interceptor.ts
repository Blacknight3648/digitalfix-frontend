import { Injectable, inject } from '@angular/core';
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';

@Injectable()
export class ClientJwtInterceptor implements HttpInterceptor {
  private readonly authService = inject(AuthService);

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (
      req.url.includes('/api/v1/auth/') ||
      req.url.includes('/api/v1/public/') ||
      (req.method === 'GET' && (req.url.includes('/api/regiones') || req.url.includes('soloActivos=true')))
    ) {
      return next.handle(req);
    }

    const token = this.authService.getClientToken();
    if (!token || req.headers.has('Authorization')) {
      return next.handle(req);
    }

    return next.handle(
      req.clone({
        setHeaders: { Authorization: `Bearer ${token}` },
      }),
    );
  }
}

