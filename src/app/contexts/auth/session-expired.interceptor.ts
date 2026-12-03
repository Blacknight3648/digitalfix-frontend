import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpRequest,
} from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthService } from './auth.service';

@Injectable()
export class SessionExpiredInterceptor implements HttpInterceptor {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private handlingSessionExpired = false;

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    if (req.url.includes('/api/v1/login/logout') || req.url.includes('/api/v1/login/me') || req.url.includes('/api/v1/auth/')) {
      return next.handle(req);
    }

    return next.handle(req).pipe(
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 401 && !this.handlingSessionExpired) {
          this.handlingSessionExpired = true;
          const isClientJwt = this.authService.isClientAuthenticated();
          void this.authService
            .clearLocalSession()
            .then(async () => {
              if (isClientJwt) {
                await this.router.navigateByUrl('/', { replaceUrl: true });
              } else {
                await this.authService.login();
              }
            })
            .finally(() => {
              this.handlingSessionExpired = false;
            });
        }
        return throwError(() => err);
      }),
    );
  }
}