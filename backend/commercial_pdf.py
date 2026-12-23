"""Informational PDF, not an invoice or fiscal document."""
import io
import re
from decimal import Decimal
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle

from policy import euro, line_cents as subtotal_cents


def make_pdf(tenant, record, title):
    out = io.BytesIO()
    styles = getSampleStyleSheet()
    def paragraph(text, style="BodyText"):
        return Paragraph(escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(text or "—"))).replace("\n", "<br/>"), styles[style])
    story = [paragraph(tenant["name"], "Heading2"), paragraph(f"{title} {record['number']}", "Title"),
             *([paragraph(record["title"])] if title == "Orçamento" else []), Spacer(1, 10),
             paragraph(f"Cliente: {record.get('customer_name') or 'Não definido'}"),
             paragraph(f"Estabelecimento: {record.get('location_name') or 'Não definido'}"),
             paragraph(f"Prazo previsto: {record.get('due_date') or 'Não definido'}"),
             Spacer(1, 10)]
    if title == "Orçamento" and record.get("valid_until"):
        story.insert(-1, paragraph("Proposta válida até: " + "/".join(reversed(record["valid_until"].split("-")))))
    rows = [[paragraph("Artigo"), paragraph("Quantidade"), paragraph("Preço unitário"), paragraph("Subtotal")]]
    for item in record.get("items", []):
        rows.append([paragraph(item["name"]), paragraph(f"{item['qty']:g}"),
                     paragraph(f"{item['unit_price']:.2f} EUR" + (f" (-{item['discount_pct']:g}%)" if item.get("discount_pct") else "")), paragraph(f"{Decimal(subtotal_cents(item)) / 100:.2f} EUR")])
    if len(rows) > 1:
        table = Table(rows, colWidths=[230, 65, 85, 85], repeatRows=1)
        table.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0), colors.HexColor("#eeeeee")), ("VALIGN",(0,0),(-1,-1),"TOP"),
                                   ("LINEBELOW",(0,0),(-1,0),1,colors.HexColor("#aaaaaa")), ("BOTTOMPADDING",(0,0),(-1,-1),7)]))
        story += [table, Spacer(1, 10)]
    items = record.get("items", [])
    if items:
        from commercial import cents
        if not record.get("discount_pct") and sum(subtotal_cents(item) for item in items) != cents(record.get("total", 0)):
            story += [paragraph("A soma dos subtotais apresentados pode diferir do total, que é arredondado após somar os artigos.")]
    if record.get("discount_pct"):
        story += [paragraph(f"Desconto comercial: {record['discount_pct']:g}% (não se aplica aos portes)")]
    for row in (record.get("vat") or {}).get("rows", []):
        story += [paragraph(f"Base a {row['rate']}%: {euro(row['net_cents'])} · IVA: {euro(row['vat_cents'])}")]
    if record.get("returned_cents"):
        story += [paragraph(f"Devolvido: {euro(record['returned_cents'])}")]
    story += [paragraph(f"Total: {record.get('total', 0):.2f} EUR", "Heading2")]
    if title == "Encomenda":
        p = record.get("payment", {})
        story += [paragraph(f"Recebido: {p.get('paid_cents',0)/100:.2f} EUR · Por receber: {p.get('outstanding_cents',0)/100:.2f} EUR")]
    story += [Spacer(1, 12), paragraph("Documento informativo. Não constitui fatura nem recibo fiscal.")]
    SimpleDocTemplate(out, pagesize=A4, title=f"{title} {record['number']}").build(story)
    return out.getvalue()
