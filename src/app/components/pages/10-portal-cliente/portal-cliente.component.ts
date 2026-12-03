import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '@contexts/auth/auth.service';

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

interface ClientOrder {
  id: string;
  createdAt: string;
  status: 'Creada' | 'Asignada' | 'En desplazamiento' | 'En ejecución' | 'Cerrada';
  address: string;
  commune: string;
  summary: string;
  total: number;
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
    id: 'OT-2026-0142',
    createdAt: '28/11/2026',
    status: 'En ejecución',
    address: 'Av. Providencia 1244, Depto 402',
    commune: 'Providencia',
    summary: 'Mantención Preventiva de Tablero General (TDA)',
    total: 77338,
  },
  {
    id: 'OT-2026-0118',
    createdAt: '19/11/2026',
    status: 'Cerrada',
    address: 'Av. Pajaritos 3195',
    commune: 'Maipú',
    summary: 'Visita Técnica Eléctrica de Emergencia + Interruptor Diferencial 25A',
    total: 69000,
  },
];

@Component({
  standalone: true,
  selector: 'app-portal-cliente',
  imports: [CommonModule, FormsModule],
  templateUrl: './portal-cliente.component.html',
  styleUrl: './portal-cliente.component.css',
})
export class PortalClienteComponent {
  readonly authService = inject(AuthService);

  readonly activeTab = signal<PortalTab>('catalogo');
  readonly filter = signal<CatalogFilter>('TODOS');
  readonly cart = signal<CartItem[]>([]);
  readonly orders = signal<ClientOrder[]>(INITIAL_ORDERS);

  address = '';
  commune = 'Santiago Centro';
  phone = '';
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

  setTab(tab: PortalTab): void {
    this.confirmationMessage = '';
    this.activeTab.set(tab);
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

  submitOrder(): void {
    if (this.cart().length === 0 || !this.address.trim()) {
      return;
    }

    const summary = this.cart()
      .map((c) => `${c.quantity}x ${c.item.name}`)
      .join(' + ');

    const newOrder: ClientOrder = {
      id: `OT-2026-${String(Math.floor(200 + Math.random() * 799))}`,
      createdAt: new Date().toLocaleDateString('es-CL'),
      status: 'Creada',
      address: this.address.trim(),
      commune: this.commune,
      summary,
      total: this.cartTotal(),
    };

    this.orders.update((list) => [newOrder, ...list]);
    this.cart.set([]);
    this.address = '';
    this.notes = '';
    this.confirmationMessage = `Solicitud ${newOrder.id} registrada correctamente.`;
    this.activeTab.set('ordenes');
  }
}
