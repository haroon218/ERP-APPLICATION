import { Injectable, inject, signal } from '@angular/core';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { clean } from '../util/body';

/** Documents the server can print by id (Settings → Print Layouts). */
export type PrintDoc =
  | 'sales.invoice'
  | 'pos.receipt'
  | 'sales.quotation'
  | 'sales.sales_order'
  | 'sales.delivery'
  | 'sales.sales_return'
  | 'acct.payment'
  | 'acct.party_statement';

/** Prints a document with the company's own layout (POST /print) through a hidden frame. */
@Injectable({ providedIn: 'root' })
export class PrintService {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  readonly busy = signal(false);

  /** `params` go to the document, e.g. from, to and side of a statement. */
  print(docType: PrintDoc, id: string, params?: Record<string, string>): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.postText('/print', clean({ doc_type: docType, id, output: 'html', params })).subscribe({
      next: (html) => {
        this.busy.set(false);
        show(html);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.toast.error('Could not print', p.detail || p.title);
      },
    });
  }

  /**
   * Opens WhatsApp with a ready message about the document to the party's phone (POST /print/share).
   * Nothing is sent until the user presses send there.
   */
  whatsapp(docType: PrintDoc, id: string, params?: Record<string, string>): void {
    if (this.busy()) return;
    this.busy.set(true);
    // Opened now, inside the click: a window opened after the answer would be blocked.
    const tab = window.open('', '_blank');
    this.api.post<{ url: string }>('/print/share', clean({ doc_type: docType, id, channel: 'whatsapp', params }), { silent: true }).subscribe({
      next: ({ url }) => {
        this.busy.set(false);
        if (!tab || !url.startsWith('https://wa.me/')) return void tab?.close();
        tab.opener = null;
        tab.location.href = url;
      },
      error: (e: unknown) => {
        this.busy.set(false);
        tab?.close();
        const p = toProblem(e);
        this.toast.error('Could not open WhatsApp', p.code === 'bad_phone' ? 'Add a phone number with its country code to the customer first.' : p.detail || p.title);
      },
    });
  }
}

/** Sandboxed: the layout may not run scripts, but the print dialog may open. */
function show(html: string): void {
  document.getElementById('erp-print')?.remove();
  const f = document.createElement('iframe');
  f.id = 'erp-print';
  f.setAttribute('sandbox', 'allow-same-origin allow-modals');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;inset-inline-start:-10000px;width:800px;height:600px;border:0';
  f.srcdoc = html;
  f.onload = () => f.contentWindow?.print();
  document.body.append(f);
}
