/**
 * create_page `layoutFrom` — kaynak sayfadaki ortak "baş" bloğunu (duyuru şeridi + Header)
 * ve ortak Footer'ı yeni sayfaya taşır.
 *
 * Neden yalnız sharedComponentId taşıyanlar: ortak bileşen örneği master'a
 * referanstır; backend bunu SharedComponentRef'e indirger, sayfa master
 * güncellenince otomatik güncel kalır. Ortak olmayan bir Header kopyalansa
 * içerik kopyası olur, iki sayfa birbirinden koparak yönetilemez hale gelirdi.
 * Düğüm id'si dahil AYNEN kopyalanır (aynı symbol örneğinin id'si sayfalar
 * arasında tekil olmak zorunda değil; doküman içinde tekil olması yeter).
 *
 * Baş bloğu (2026-11-15): Header her zaman ilk kök düğüm değil — ör. tecof.com'da sıra
 * PromoBar (ortak) → MegaHeader (ortak) → gövde → Footer (ortak). Eskiden yalnız content[0]
 * Header sayıldığı için PromoBar'lı sayfadan yeni sayfaya ne Header ne PromoBar geçiyordu.
 * Kural: baştan itibaren ARDIŞIK ortak kök düğümler taranır; ilk ortak olmayan düğümde
 * (ya da son düğüm olan Footer adayında) durulur. Bu blokta tipi /Header/ olan bir düğüm
 * varsa blok o Header'a KADAR (dahil) taşınır (`leading`). Header'dan sonra gelen ortak
 * düğümler gövde sayılır ve taşınmaz (sayfaya özgü ortak bir banner her yeni sayfaya
 * yayılmasın). Blokta Header yoksa baş taşınmaz (eski davranış: header "missing"/"not-symbol").
 */

import type { TecofDocument, TecofNode } from "../types.js";
import { SHARED_COMPONENT_PROP } from "../types.js";
import { collectDescendantZoneKeys, deepClone, isNodeLike } from "./tree.js";

export type LayoutPart = { node: TecofNode; zones: Record<string, TecofNode[]> };

/** Parçanın neden alınmadığı — backend raporuyla aynı neden kodları */
export type LayoutSkipReason = "not-symbol" | "missing";

export type ExtractedLayout = {
    /** Baş bloğundaki Header parçası (leading içinde de bulunur); yoksa null */
    header: LayoutPart | null;
    footer: LayoutPart | null;
    /**
     * Sayfanın başına SIRAYLA eklenecek ortak parçalar (ör. [PromoBar, MegaHeader]); header
     * varsa son elemanı odur. Eski çağıranlar için isteğe bağlı: yoksa yalnız header kullanılır.
     */
    leading?: LayoutPart[];
    warnings: string[];
    /** Alınmayan parçanın nedeni; alındıysa null */
    reasons: { header: LayoutSkipReason | null; footer: LayoutSkipReason | null };
};

const HEADER_RE = /Header/i;
const FOOTER_RE = /Footer/i;

const isShared = (node: TecofNode | undefined): boolean =>
    !!node && isNodeLike(node) && !!node.props?.[SHARED_COMPONENT_PROP];

function partOf(source: TecofDocument, node: TecofNode): LayoutPart {
    const zones: Record<string, TecofNode[]> = {};
    for (const key of collectDescendantZoneKeys(source, node.props.id)) {
        zones[key] = deepClone(source.zones[key]);
    }
    return { node: deepClone(node), zones };
}

const notSymbolWarning = (type: string) =>
    `Kaynak sayfadaki ${type} ortak bileşen değil (sharedComponentId yok); kopyalanmadı. Panelden "ortak bileşen yap" ile paylaşın ya da layoutFrom:"none" verip Header/Footer'ı sections içinde yazın.`;
const missingWarning = (label: string) =>
    `Kaynak sayfada ${label} bulunamadı; yeni sayfa ${label.toLowerCase()}'sız oluşturuldu.`;

export function extractLayout(source: TecofDocument): ExtractedLayout {
    const warnings: string[] = [];
    const content = Array.isArray(source?.content) ? source.content : [];
    const last = content.length > 1 ? content[content.length - 1] : undefined;
    /* Footer adayı (Footer tipli son düğüm) baş taramasına girmez. Son düğüm Footer DEĞİLSE
       taramaya girer: [PromoBar, Header] gibi gövdesiz/footersız kaynakta Header kaybolmasın. */
    const scanEnd = last && isNodeLike(last) && FOOTER_RE.test(last.type) ? content.length - 1 : content.length;

    // ── Baş bloğu: ardışık ortak kök düğümler ───────────────────────────
    let stop = 0;
    while (stop < scanEnd && isShared(content[stop]) && !FOOTER_RE.test(content[stop].type)) stop++;
    let headerIdx = -1;
    for (let i = 0; i < stop; i++) if (HEADER_RE.test(content[i].type)) { headerIdx = i; break; }

    let header: LayoutPart | null = null;
    let headerReason: LayoutSkipReason | null = null;
    const leading: LayoutPart[] = [];
    if (headerIdx >= 0) {
        for (let i = 0; i <= headerIdx; i++) leading.push(partOf(source, content[i]));
        header = leading[headerIdx];
    } else {
        /* Bloğun hemen ardındaki düğüm ortak olmayan bir Header ise eski "not-symbol" uyarısı */
        const next = content[stop];
        if (next && isNodeLike(next) && HEADER_RE.test(next.type) && !isShared(next)) {
            warnings.push(notSymbolWarning(next.type));
            headerReason = "not-symbol";
        } else {
            warnings.push(missingWarning("Header"));
            headerReason = "missing";
        }
    }

    // ── Footer: son kök düğüm ────────────────────────────────────────────
    let footer: LayoutPart | null = null;
    let footerReason: LayoutSkipReason | null = null;
    if (!last || !isNodeLike(last) || !FOOTER_RE.test(last.type)) {
        warnings.push(missingWarning("Footer"));
        footerReason = "missing";
    } else if (!isShared(last)) {
        warnings.push(notSymbolWarning(last.type));
        footerReason = "not-symbol";
    } else {
        footer = partOf(source, last);
    }

    return { header, footer, leading, warnings, reasons: { header: headerReason, footer: footerReason } };
}

/** Başa eklenecek parçalar — `leading` yoksa (eski biçim) yalnız header */
export function leadingParts(layout: ExtractedLayout): LayoutPart[] {
    if (layout.leading && layout.leading.length) return layout.leading;
    return layout.header ? [layout.header] : [];
}

/** Baş bloğunu (PromoBar + Header) sırasıyla başa, footer'ı sona ekler (id çakışması çağıranın sorumluluğunda — usedIds'i tohumlayın). */
export function applyLayout(doc: TecofDocument, layout: ExtractedLayout): TecofDocument {
    const lead = leadingParts(layout);
    if (lead.length) {
        doc.content.unshift(...lead.map((p) => p.node));
        for (const p of lead) Object.assign(doc.zones, p.zones);
    }
    if (layout.footer) {
        doc.content.push(layout.footer.node);
        Object.assign(doc.zones, layout.footer.zones);
    }
    return doc;
}

/** Layout parçalarındaki tüm id'ler — build'den önce usedIds'e eklenir ki çakışma olmasın. */
export function layoutIds(layout: ExtractedLayout): string[] {
    const ids: string[] = [];
    for (const part of [...leadingParts(layout), layout.footer]) {
        if (!part) continue;
        ids.push(part.node.props.id);
        for (const list of Object.values(part.zones)) for (const n of list) if (n?.props?.id) ids.push(n.props.id);
    }
    return ids;
}

/**
 * dryRun yanıtındaki kısa `layout` özeti: header/footer tip adı (eski alanlar, değişmedi) +
 * başa bağlanan ortak blok tipleri sırayla (ör. ["PromoBar","MegaHeader"]).
 */
export function layoutSummary(layout: ExtractedLayout): { header: string | null; footer: string | null; leading: string[] } {
    return {
        header: layout.header?.node.type ?? null,
        footer: layout.footer?.node.type ?? null,
        leading: leadingParts(layout).map((p) => p.node.type),
    };
}
