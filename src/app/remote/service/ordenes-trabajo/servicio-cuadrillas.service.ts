import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { CuadrillaResumen } from '../../dto/orden-trabajo.dto';

export interface CrearCuadrillaPeticion {
    nombre: string;
    idTecnicoLider: number;
    miembros: number[];
}

export interface ActualizarCuadrillaPeticion {
    nombre: string;
    idTecnicoLider: number;
    estado: string;
}

@Injectable({
    providedIn: 'root',
})
export class ServicioCuadrillas {
    private readonly http = inject(HttpClient);
    private readonly ruta = `${API_URL}/api/cuadrillas`;

    listar(estado?: string): Observable<CuadrillaResumen[]> {
        let params = new HttpParams();
        if (estado) {
            params = params.set('estado', estado);
        }
        return this.http.get<CuadrillaResumen[]>(this.ruta, { params });
    }

    crear(peticion: CrearCuadrillaPeticion): Observable<CuadrillaResumen> {
        return this.http.post<CuadrillaResumen>(this.ruta, peticion);
    }

    actualizar(id: number, peticion: ActualizarCuadrillaPeticion): Observable<CuadrillaResumen> {
        return this.http.put<CuadrillaResumen>(`${this.ruta}/${id}`, peticion);
    }

    agregarMiembro(idCuadrilla: number, idTecnico: number): Observable<CuadrillaResumen> {
        return this.http.post<CuadrillaResumen>(`${this.ruta}/${idCuadrilla}/miembros/${idTecnico}`, {});
    }

    quitarMiembro(idCuadrilla: number, idTecnico: number): Observable<CuadrillaResumen> {
        return this.http.delete<CuadrillaResumen>(`${this.ruta}/${idCuadrilla}/miembros/${idTecnico}`);
    }

    eliminar(idCuadrilla: number): Observable<void> {
        return this.http.delete<void>(`${this.ruta}/${idCuadrilla}`);
    }
}

