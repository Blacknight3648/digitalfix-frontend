import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MsalService } from '@azure/msal-angular';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '@contexts/auth/auth.service';
import { environment } from '@config/environment';
import { ocultarPantallaCarga } from '@config/pantalla-carga';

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
  readonly cart = signal<CartItem[]>([]);
  readonly orders = signal<ClientOrder[]>(INITIAL_ORDERS);
  readonly selectedInvoice = signal<ClientOrder | null>(null);
  readonly cartOpen = signal(false);
  readonly clientLoginOpen = signal(false);
  readonly submitting = signal(false);

  // Login modal para clientes (JWT Bearer)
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
  phone = '';
  address = '';
  commune = 'Santiago Centro';
  notes = '';
  confirmationMessage = '';

  readonly filteredCatalog = computed(() => {
    const f = this.filter();
    return f === 'TODOS' ? CLIENT_CATALOG : CLIENT_CATALOG.filter((item) => item.type === f);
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
    ocultarPantallaCarga();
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

  openClientLogin(): void {
    this.loginError = '';
    this.clientLoginOpen.set(true);
  }

  closeClientLogin(): void {
    this.clientLoginOpen.set(false);
  }

  submitClientJwtLogin(): void {
    if (!this.loginEmail.trim() || !this.loginPassword) {
      this.loginError = 'Ingresa tu correo y contraseña.';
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
            : 'No se pudo conectar con el servicio de clientes. Puedes usar el acceso demo.';
      })
      .finally(() => {
        this.loginLoading = false;
      });
  }

  loginClientDemo(): void {
    this.authService.loginClientDemo(this.loginEmail || 'cliente@digitalfix.cl');
    const current = this.authService.currentUser();
    if (current) {
      this.clientName = current.name;
      this.clientEmail = current.email;
    }
    this.clientLoginOpen.set(false);
  }

  async submitOrder(): Promise<void> {
    if (this.cart().length === 0 || !this.address.trim() || !this.clientEmail.trim()) {
      return;
    }

    this.submitting.set(true);
    const seq = Math.floor(200 + Math.random() * 799);
    const orderId = `OC-2026-0${seq}`;
    const invoiceNumber = `F-000${seq}`;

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

    let smtpStatus: 'ENVIADO' | 'SIMULADO' = 'SIMULADO';
    try {
      await firstValueFrom(
        this.plainHttp.post(`${environment.bffUrl}/api/v1/public/orden-compra`, {
          orderId,
          invoiceNumber,
          clientName: this.clientName.trim() || 'Cliente DigitalFix',
          clientRut: this.clientRut.trim() || 'Sin RUT',
          clientEmail: this.clientEmail.trim(),
          clientPhone: this.phone.trim() || 'No informado',
          address: this.address.trim(),
          commune: this.commune,
          notes: this.notes.trim(),
          lines,
          subtotal,
          iva,
          total,
        }),
      );
      smtpStatus = 'ENVIADO';
    } catch {
      smtpStatus = 'SIMULADO';
    }

    const newOrder: ClientOrder = {
      id: orderId,
      invoiceNumber,
      createdAt: new Date().toLocaleDateString('es-CL'),
      status: 'Creada',
      clientName: this.clientName.trim() || 'Cliente DigitalFix',
      clientRut: this.clientRut.trim() || 'Sin RUT',
      clientEmail: this.clientEmail.trim(),
      clientPhone: this.phone.trim() || 'No informado',
      address: this.address.trim(),
      commune: this.commune,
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
        ? `Orden de Compra ${newOrder.id} y Factura ${newOrder.invoiceNumber} enviadas por SMTP a ${newOrder.clientEmail}.`
        : `Orden de Compra ${newOrder.id} y Factura Simulada ${newOrder.invoiceNumber} generadas para ${newOrder.clientEmail}.`;
    this.activeTab.set('ordenes');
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
