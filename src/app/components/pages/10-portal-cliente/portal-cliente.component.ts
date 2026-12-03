import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpBackend, HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MsalService } from '@azure/msal-angular';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '@contexts/auth/auth.service';
import { environment } from '@config/environment';
import { ocultarPantallaCarga } from '@config/pantalla-carga';
import { CHILE_REGIONES_FALLBACK } from '@data/chile-regiones.data';
import { Comuna, Region } from '@remote/dto/ubicacion.dto';
import { formatearRut, rutValido } from '@utils/formato-chile';
import { ServicioCatalogo } from '@remote/dto/catalogo-servicio.dto';
import { Repuesto } from '@remote/dto/repuesto.dto';
import { CrearOrdenTrabajoPeticion, OrdenTrabajo } from '@remote/dto/orden-trabajo.dto';
import { Pagina } from '@remote/dto/pagina.dto';

type PortalTab = 'catalogo' | 'solicitud' | 'ordenes';
type CatalogFilter = 'TODOS' | 'SERVICIO' | 'REPUESTO';

interface ClientCatalogItem {
  id: number;
  code: string;
  name: string;
  description: string;
  category: string;
  type: 'SERVICIO' | 'REPUESTO';
  price: number;
}

interface CartItem {
  item: ClientCatalogItem;
  quantity: number;
}

interface OrderLine {
  code: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

interface ClientOrder {
  id: string;
  invoiceNumber: string;
  createdAt: string;
  status: 'Creada' | 'Asignada' | 'En desplazamiento' | 'En ejecución' | 'Cerrada';
  clientName: string;
  clientRut: string;
  clientEmail: string;
  clientPhone: string;
  address: string;
  commune: string;
  notes: string;
  lines: OrderLine[];
  subtotal: number;
  iva: number;
  total: number;
  smtpStatus: 'ENVIADO' | 'SIMULADO';
}

const CLIENT_CATALOG: ClientCatalogItem[] = [
  {
    id: 1,
    code: 'SRV-EMG-24',
    name: 'Visita Técnica Eléctrica de Emergencia',
    description: 'Diagnóstico en terreno por corte, falla de protecciones o cortocircuito.',
    category: 'Emergencias',
    type: 'SERVICIO',
    price: 34990,
  },
  {
    id: 2,
    code: 'SRV-TAB-02',
    name: 'Mantención Preventiva de Tablero General (TDA)',
    description: 'Reapriete de bornes, limpieza técnica y balanceo de cargas.',
    category: 'Tableros',
    type: 'SERVICIO',
    price: 64990,
  },
  {
    id: 3,
    code: 'SRV-SEC-01',
    name: 'Normalización Eléctrica y Tramitación TE1 SEC',
    description: 'Regularización normativa y declaración TE1 ante la SEC.',
    category: 'Certificación SEC',
    type: 'SERVICIO',
    price: 189990,
  },
  {
    id: 4,
    code: 'REP-DIF-25',
    name: 'Interruptor Diferencial Bipolar 25A 30mA',
    description: 'Protección diferencial certificada para circuitos domiciliarios y comerciales.',
    category: 'Protecciones',
    type: 'REPUESTO',
    price: 22990,
  },
  {
    id: 5,
    code: 'REP-AUT-16',
    name: 'Automático Termomagnético 16A Curva C',
    description: 'Disyuntor modular DIN para circuitos de iluminación y enchufes.',
    category: 'Protecciones',
    type: 'REPUESTO',
    price: 9990,
  },
];

const INITIAL_ORDERS: ClientOrder[] = [
  {
    id: 'OC-2026-0142',
    invoiceNumber: 'F-000142',
    createdAt: '28/11/2026',
    status: 'En ejecución',
    clientName: 'Cliente DigitalFix',
    clientRut: '76.123.456-7',
    clientEmail: 'cliente@digitalfix.cl',
    clientPhone: '+56 9 8222 1100',
    address: 'Av. Providencia 1244, Depto 402',
    commune: 'Providencia',
    notes: 'Revisión de tablero general.',
    lines: [
      {
        code: 'SRV-TAB-02',
        name: 'Mantención Preventiva de Tablero General (TDA)',
        quantity: 1,
        unitPrice: 64990,
        subtotal: 64990,
      },
    ],
    subtotal: 64990,
    iva: 12348,
    total: 77338,
    smtpStatus: 'SIMULADO',
  },
];

@Component({
  standalone: true,
  selector: 'app-portal-cliente',
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './portal-cliente.component.html',
  styleUrl: './portal-cliente.component.css',
})
export class PortalClienteComponent implements OnInit {
  private readonly msalService = inject(MsalService, { optional: true });
  private readonly router = inject(Router);
  private readonly plainHttp = new HttpClient(inject(HttpBackend));
  readonly authService = inject(AuthService);

  readonly activeTab = signal<PortalTab>('catalogo');
  readonly filter = signal<CatalogFilter>('TODOS');
  readonly searchQuery = signal('');
  readonly cart = signal<CartItem[]>([]);
  readonly orders = signal<ClientOrder[]>(INITIAL_ORDERS);
  readonly selectedInvoice = signal<ClientOrder | null>(null);
  readonly cartOpen = signal(false);
  readonly clientLoginOpen = signal(false);
  readonly authModalMode = signal<'login' | 'register'>('login');
  readonly submitting = signal(false);
  readonly catalogItems = signal<ClientCatalogItem[]>(CLIENT_CATALOG);
  readonly backendConnected = signal(false);
  readonly loadingCatalog = signal(false);
  readonly regiones = signal<Region[]>(
    CHILE_REGIONES_FALLBACK.map(({ idRegion, nombre, numeroRomano }) => ({ idRegion, nombre, numeroRomano })),
  );
  readonly comunas = signal<Comuna[]>(
    CHILE_REGIONES_FALLBACK.find((r) => r.idRegion === 13)?.comunas ?? [],
  );

  // Login / Registro modal para clientes
  loginName = '';
  loginEmail = '';
  loginPassword = '';
  loginError = '';
  loginLoading = false;

  readonly footerServices = [
    'Emergencias 24/7',
    'Mantención de Tableros TDA/TG',
    'Termografía Infrarroja',
    'Certificación SEC (TE1)',
    'Grupos Electrógenos & TTA',
  ];

  readonly footerParts = [
    'Disyuntores Diferenciales',
    'Automáticos Legrand & Schneider',
    'Cables Libres de Halógeno',
    'Equipos Iluminación LED',
    'Barras de Distribución Tetrapolar',
  ];

  readonly footerBranches = [
    { region: 'Región de Valparaíso', cities: ['Valparaíso', 'Viña del Mar', 'Quilpué', 'Villa Alemana'] },
    { region: 'Región Metropolitana', cities: ['Santiago Centro', 'Providencia', 'Maipú'] },
    { region: "Región de O'Higgins", cities: ['Rancagua'] },
    { region: 'Región de Coquimbo', cities: ['La Serena'] },
  ];

  // Indica si estamos en la portada pública '/' (sin MainLayout)
  get isPublicStorefront(): boolean {
    return this.router.url === '/' || this.router.url.startsWith('/#') || this.router.url.startsWith('/?');
  }

  clientName = '';
  clientRut = '';
  clientEmail = '';
  phoneDigits = '';
  address = '';
  selectedRegionId = 13;
  selectedComunaId = 13101;
  commune = 'Santiago';
  notes = '';
  confirmationMessage = '';

  readonly filteredCatalog = computed(() => {
    const f = this.filter();
    const q = this.searchQuery().trim().toLowerCase();
    return this.catalogItems().filter((item) => {
      if (f !== 'TODOS' && item.type !== f) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  });

  readonly cartCount = computed(() => this.cart().reduce((acc, c) => acc + c.quantity, 0));
  readonly cartSubtotal = computed(() => this.cart().reduce((acc, c) => acc + c.item.price * c.quantity, 0));
  readonly cartIva = computed(() => Math.round(this.cartSubtotal() * 0.19));
  readonly cartTotal = computed(() => this.cartSubtotal() + this.cartIva());

  ngOnInit(): void {
    // Si un colaborador vuelve desde Microsoft SSO hacia '/', lo redirigimos a /home.
    if (this.isPublicStorefront && this.msalService?.instance.getActiveAccount()) {
      this.authService.syncFromActiveAccount();
      void this.authService.loadSession().finally(() => {
        void this.router.navigateByUrl('/home', { replaceUrl: true }).finally(() => ocultarPantallaCarga());
      });
      return;
    }

    this.authService.restoreClientSession();
    const current = this.authService.currentUser();
    if (current) {
      this.clientName = current.name;
      this.clientEmail = current.email;
    }
    void this.cargarDesdeMicroservicios();
    ocultarPantallaCarga();
  }

  private authHeaders(): HttpHeaders {
    const token = this.authService.getClientToken();
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : new HttpHeaders();
  }

  get isRutValid(): boolean {
    return rutValido(this.clientRut);
  }

  get isPhoneValid(): boolean {
    return this.phoneDigits.replace(/\D/g, '').length === 8;
  }

  get formattedPhoneFull(): string {
    const d = this.phoneDigits.replace(/\D/g, '');
    return d.length === 8 ? `+56 9 ${d.slice(0, 4)} ${d.slice(4, 8)}` : '';
  }

  get selectedRegionName(): string {
    return this.regiones().find((r) => r.idRegion === Number(this.selectedRegionId))?.nombre ?? 'Metropolitana de Santiago';
  }

  onRutInput(value: string): void {
    this.clientRut = formatearRut(value);
  }

  onPhoneInput(value: string): void {
    const digits = value.replace(/\D/g, '').slice(0, 8);
    this.phoneDigits = digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;
  }

  async onRegionChange(regionId: number | string): Promise<void> {
    this.selectedRegionId = Number(regionId);
    const headers = this.authHeaders();
    try {
      const dbComunas = await firstValueFrom(
        this.plainHttp.get<Comuna[]>(`${environment.bffUrl}/api/regiones/${this.selectedRegionId}/comunas`),
      );
      if (Array.isArray(dbComunas) && dbComunas.length > 0) {
        this.comunas.set(dbComunas);
        this.selectedComunaId = dbComunas[0].idComuna;
        this.commune = dbComunas[0].nombre;
        return;
      }
    } catch {
      // Fallback al catálogo nacional local de Chile
    }
    const local = CHILE_REGIONES_FALLBACK.find((r) => r.idRegion === this.selectedRegionId)?.comunas ?? [];
    this.comunas.set(local);
    this.selectedComunaId = local[0]?.idComuna ?? 13101;
    this.commune = local[0]?.nombre ?? '';
  }

  onComunaChange(idComuna: number | string): void {
    this.selectedComunaId = Number(idComuna);
    const found = this.comunas().find((c) => c.idComuna === this.selectedComunaId);
    if (found) {
      this.commune = found.nombre;
    }
  }

  async cargarDesdeMicroservicios(): Promise<void> {
    this.loadingCatalog.set(true);
    const headers = this.authHeaders();
    // Vitrina pública: servicios y repuestos activos van sin token (el BFF los permite sin sesión).
    const params = new HttpParams().set('soloActivos', 'true');

    const token = this.authService.getClientToken();
    const ordenesRequest = token
      ? firstValueFrom(
          this.plainHttp.get<Pagina<OrdenTrabajo>>(`${environment.bffUrl}/api/ordenes-trabajo`, {
            headers,
            params: new HttpParams().set('pagina', '0').set('tamano', '20'),
          }),
        )
      : Promise.resolve(null);

    const [serviciosRes, repuestosRes, ordenesRes, regionesRes] = await Promise.allSettled([
      firstValueFrom(
        this.plainHttp.get<ServicioCatalogo[]>(`${environment.bffUrl}/api/servicios`, { params }),
      ),
      firstValueFrom(
        this.plainHttp.get<Repuesto[]>(`${environment.bffUrl}/api/catalog/repuestos`, { params }),
      ),
      ordenesRequest,
      firstValueFrom(
        this.plainHttp.get<Region[]>(`${environment.bffUrl}/api/regiones`),
      ),
    ]);

    if (regionesRes.status === 'fulfilled' && Array.isArray(regionesRes.value) && regionesRes.value.length > 0) {
      this.regiones.set(regionesRes.value);
      const rm = regionesRes.value.find((r) => r.idRegion === 13) ?? regionesRes.value[0];
      await this.onRegionChange(rm.idRegion);
    }

    const mergedCatalog: ClientCatalogItem[] = [];
    let anyConnected = false;

    if (serviciosRes.status === 'fulfilled' && Array.isArray(serviciosRes.value)) {
      anyConnected = true;
      for (const s of serviciosRes.value) {
        mergedCatalog.push({
          id: s.idServicio,
          code: s.codigo,
          name: s.nombre,
          description: s.descripcion || 'Servicio técnico especializado en terreno.',
          category: 'Servicios',
          type: 'SERVICIO',
          price: s.tarifa,
        });
      }
    }

    if (repuestosRes.status === 'fulfilled' && Array.isArray(repuestosRes.value)) {
      anyConnected = true;
      for (const r of repuestosRes.value) {
        mergedCatalog.push({
          id: 100000 + r.idRepuesto,
          code: r.codigo,
          name: r.nombre,
          description: r.descripcion || `Stock disponible: ${r.stockDisponible} ${r.unidadMedida}`,
          category: 'Repuestos',
          type: 'REPUESTO',
          price: r.precioUnitario,
        });
      }
    }

    if (mergedCatalog.length > 0) {
      this.catalogItems.set(mergedCatalog);
    }

    if (ordenesRes.status === 'fulfilled' && Array.isArray(ordenesRes.value?.contenido)) {
      anyConnected = true;
      const mappedOrders: ClientOrder[] = ordenesRes.value.contenido.map((ot) => {
        const lines: OrderLine[] = (ot.servicios ?? []).map((s) => ({
          code: `SRV-${s.idServicio}`,
          name: s.descripcionManoObra,
          quantity: 1,
          unitPrice: s.precioManoObra,
          subtotal: s.precioManoObra,
        }));
        const subtotal = ot.totalManoObra || lines.reduce((acc, l) => acc + l.subtotal, 0);
        const iva = Math.round(subtotal * 0.19);
        return {
          id: `OT-${ot.idOrdenTrabajo}`,
          invoiceNumber: `F-${String(ot.idOrdenTrabajo).padStart(6, '0')}`,
          createdAt: ot.fechaIngreso ? new Date(ot.fechaIngreso).toLocaleDateString('es-CL') : '-',
          status: (ot.estado as ClientOrder['status']) || 'Creada',
          clientName: ot.cliente?.nombreCompleto || 'Cliente DigitalFix',
          clientRut: ot.cliente?.rut || 'Sin RUT',
          clientEmail: this.clientEmail || 'cliente@digitalfix.cl',
          clientPhone: this.formattedPhoneFull || '-',
          address: ot.observaciones || 'Atención en terreno',
          commune: this.commune,
          notes: ot.observaciones || '',
          lines,
          subtotal,
          iva,
          total: subtotal + iva,
          smtpStatus: 'ENVIADO',
        };
      });
      if (mappedOrders.length > 0) {
        this.orders.set(mappedOrders);
      }
    }

    this.backendConnected.set(anyConnected);
    this.loadingCatalog.set(false);
  }

  selectHeaderNav(tab: PortalTab, filter: CatalogFilter = 'TODOS'): void {
    this.confirmationMessage = '';
    this.activeTab.set(tab);
    if (tab === 'catalogo') {
      this.filter.set(filter);
    }
  }

  addToCart(item: ClientCatalogItem): void {
    this.confirmationMessage = '';
    this.cart.update((items) => {
      const existing = items.find((c) => c.item.id === item.id);
      if (existing) {
        return items.map((c) => (c.item.id === item.id ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [...items, { item, quantity: 1 }];
    });
  }

  updateQuantity(itemId: number, delta: number): void {
    this.cart.update((items) =>
      items
        .map((c) => (c.item.id === itemId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  }

  removeFromCart(itemId: number): void {
    this.cart.update((items) => items.filter((c) => c.item.id !== itemId));
  }

  proceedToCheckout(): void {
    this.cartOpen.set(false);
    this.activeTab.set('solicitud');
  }

  openClientLogin(mode: 'login' | 'register' = 'login'): void {
    this.loginError = '';
    this.authModalMode.set(mode);
    this.clientLoginOpen.set(true);
  }

  closeClientLogin(): void {
    this.clientLoginOpen.set(false);
  }

  submitClientAuth(): void {
    if (!this.loginEmail.trim() || !this.loginPassword) {
      this.loginError = 'Ingresa tu correo y contraseña.';
      return;
    }
    if (this.authModalMode() === 'register') {
      this.authService.loginClientDemo(this.loginEmail);
      const current = this.authService.currentUser();
      if (current && this.loginName.trim()) {
        current.name = this.loginName.trim();
        this.clientName = this.loginName.trim();
      } else if (current) {
        this.clientName = current.name;
      }
      this.clientEmail = this.loginEmail.trim();
      this.loginPassword = '';
      this.clientLoginOpen.set(false);
      return;
    }

    this.loginError = '';
    this.loginLoading = true;
    this.authService
      .loginClientWithJwt(this.loginEmail, this.loginPassword)
      .then(() => {
        const current = this.authService.currentUser();
        if (current) {
          this.clientName = current.name;
          this.clientEmail = current.email;
        }
        this.loginPassword = '';
        this.clientLoginOpen.set(false);
      })
      .catch((err: { status?: number }) => {
        this.loginError =
          err?.status === 401 || err?.status === 403
            ? 'Correo o contraseña incorrectos.'
            : 'No se pudo iniciar sesión. Intenta nuevamente.';
      })
      .finally(() => {
        this.loginLoading = false;
      });
  }

  async submitOrder(): Promise<void> {
    if (
      this.cart().length === 0 ||
      !this.address.trim() ||
      !this.clientEmail.trim() ||
      !this.isRutValid ||
      !this.isPhoneValid
    ) {
      return;
    }

    this.submitting.set(true);
    const seq = Math.floor(200 + Math.random() * 799);
    let orderId = `OC-2026-0${seq}`;
    let invoiceNumber = `F-000${seq}`;
    let numericOrderId = seq;
    let smtpStatus: 'ENVIADO' | 'SIMULADO' = 'SIMULADO';

    const lines: OrderLine[] = this.cart().map((c) => ({
      code: c.item.code,
      name: c.item.name,
      quantity: c.quantity,
      unitPrice: c.item.price,
      subtotal: c.item.price * c.quantity,
    }));

    const subtotal = this.cartSubtotal();
    const iva = this.cartIva();
    const total = this.cartTotal();

    // 1. Registrar pedido en ms-workorders (vía BFF público) para que aparezca en Órdenes de trabajo de empleados.
    const rawAddr = this.address.trim();
    const addrMatch = rawAddr.match(/^(.*?)\s+(\d+[A-Za-z0-9-]*)$/);
    const calle = addrMatch ? addrMatch[1].trim() : rawAddr;
    const numero = addrMatch ? addrMatch[2] : 'S/N';

    const portalOrderPayload = {
      codigoPedido: orderId,
      cliente: {
        rut: this.clientRut.trim(),
        nombre: (this.clientName.trim() || 'CLIENTE DIGITALFIX').toUpperCase(),
        telefono: this.formattedPhoneFull.replace(/\s+/g, ''),
        email: this.clientEmail.trim(),
      },
      direccion: {
        idComuna: this.selectedComunaId,
        calle,
        numero,
        detalle: null,
        referencia: null,
        codigoPostal: null,
      },
      servicios: this.cart()
        .filter((c) => c.item.type === 'SERVICIO')
        .map((c) => c.item.id),
      repuestos: this.cart()
        .filter((c) => c.item.type === 'REPUESTO')
        .map((c) => ({
          idRepuesto: c.item.id >= 100000 ? c.item.id - 100000 : c.item.id,
          codigo: c.item.code,
          nombre: c.item.name,
          cantidad: c.quantity,
        })),
      horarioPreferido: 'Bloque estándar (2 a 4 hrs)',
      notas: this.notes.trim() || null,
    };

    try {
      const created = await firstValueFrom(
        this.plainHttp.post<{ idOrdenTrabajo?: number }>(
          `${environment.bffUrl}/api/v1/public/ordenes-trabajo`,
          portalOrderPayload,
        ),
      );
      if (created?.idOrdenTrabajo) {
        numericOrderId = created.idOrdenTrabajo;
        orderId = `OT-${created.idOrdenTrabajo}`;
        invoiceNumber = `F-${String(created.idOrdenTrabajo).padStart(6, '0')}`;
      }
      this.backendConnected.set(true);
    } catch (err) {
      console.error('[PortalCliente] Error registrando OT en ms-workorders:', err);
    }

    // 2. Envío real por SMTP (ms-notify vía BFF) con la plantilla de Comprobante / Factura.
    const fmtClp = (n: number) => `$${n.toLocaleString('es-CL')}`;
    const emailPayload = {
      emailTo: this.clientEmail.trim(),
      subject: `DigitalFix — Comprobante ${invoiceNumber} (${orderId})`,
      templateName: 'purchase-invoice',
      workOrderId: numericOrderId,
      clientName: this.clientName.trim() || 'Cliente DigitalFix',
      templateAttributes: {
        invoiceNumber,
        orderId,
        orderDate: new Date().toLocaleDateString('es-CL'),
        clientRut: this.clientRut.trim(),
        clientEmail: this.clientEmail.trim(),
        clientPhone: this.formattedPhoneFull,
        serviceAddress: `${this.address.trim()}, ${this.commune}, ${this.selectedRegionName}`,
        notes: this.notes.trim(),
        lines: lines.map((l) => ({
          code: l.code,
          name: l.name,
          quantity: l.quantity,
          unitPriceFormatted: fmtClp(l.unitPrice),
          subtotalFormatted: fmtClp(l.subtotal),
        })),
        subtotalFormatted: fmtClp(subtotal),
        ivaFormatted: fmtClp(iva),
        totalFormatted: fmtClp(total),
      },
    };

    try {
      await firstValueFrom(
        this.plainHttp.post(`${environment.bffUrl}/api/v1/public/notificaciones/email`, emailPayload),
      );
      smtpStatus = 'ENVIADO';
      this.backendConnected.set(true);
    } catch {
      smtpStatus = 'SIMULADO';
    }

    const newOrder: ClientOrder = {
      id: orderId,
      invoiceNumber,
      createdAt: new Date().toLocaleDateString('es-CL'),
      status: 'Creada',
      clientName: this.clientName.trim() || 'Cliente DigitalFix',
      clientRut: this.clientRut.trim(),
      clientEmail: this.clientEmail.trim(),
      clientPhone: this.formattedPhoneFull,
      address: this.address.trim(),
      commune: `${this.commune}, ${this.selectedRegionName}`,
      notes: this.notes.trim(),
      lines,
      subtotal,
      iva,
      total,
      smtpStatus,
    };

    this.orders.update((list) => [newOrder, ...list]);
    this.cart.set([]);
    this.address = '';
    this.notes = '';
    this.submitting.set(false);
    this.selectedInvoice.set(newOrder);
    this.confirmationMessage =
      smtpStatus === 'ENVIADO'
        ? `Orden de Compra ${newOrder.id} confirmada. Enviamos el detalle de tu visita a ${newOrder.clientEmail}.`
        : `Orden de Compra ${newOrder.id} registrada para ${newOrder.clientEmail}.`;
    this.activeTab.set(this.authService.currentUser() ? 'ordenes' : 'catalogo');
  }

  openInvoice(order: ClientOrder): void {
    this.selectedInvoice.set(order);
  }

  closeInvoice(): void {
    this.selectedInvoice.set(null);
  }

  printInvoice(): void {
    if (typeof window !== 'undefined') {
      window.print();
    }
  }
}
