// Una página de un listado (PaginaResponse del backend).
// En el frontend `pagina` parte en 1, como la muestra el paginador; el servicio HTTP la convierte
// desde y hacia la API, que la numera desde 0.
export interface Pagina<T> {
    contenido: T[];
    pagina: number;
    tamano: number;
    totalElementos: number;
    totalPaginas: number;
}
