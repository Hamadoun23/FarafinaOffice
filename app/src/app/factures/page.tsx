"use client";

import { useEffect, useMemo, useState } from "react";
import Shell from "@/components/Shell";
import { Champ, Confirm, Ico, Modal, Chargement, Vide, toast } from "@/components/ui";
import { DEVISES, jour, majChamp, montant, supprimer, useTable } from "@/lib/db";
import { supabase } from "@/lib/supabase";
import {
  Facture, LigneFacture as Ligne, MODES_PAIEMENT, Paiement, STATUTS_FACTURE as STATUTS,
  numeroFacture, remiseLigne, soldeFacture, statutFacture as st, statutSelonPaiements, totalFacture, totalLigne,
} from "@/lib/facture";
type Client = { id: string; name: string; company: string | null; phone: string | null; email: string | null; country: string | null; reference: string };
type Produit = { id: string; ref: string; fr_name: string; price: number | null };
type Reglage = { key: string; value: string };

/* Le prix, la quantite et la remise restent du texte pendant la saisie :
   un champ controle qui les convertit en nombre a chaque frappe efface le
   "," ou le "." des qu'il est tape (12 devient 120 avant qu'on ait pu
   taper "12,90"). La conversion n'a lieu qu'au moment des totaux et de
   l'enregistrement — voir n() ci-dessous. */
type LigneForm = Omit<Ligne, "rate" | "qty" | "discount"> & {
  rate: number | string; qty: number | string; discount: number | string;
};
const n = (v: unknown) => Number(String(v ?? "").replace(",", ".")) || 0;
/** Meme raison pour le montant d'un paiement. */
type PaiementForm = Omit<Paiement, "amount"> & { amount: number | string };

/** Nom, societe, reference et telephone d'un client, pour la recherche
    en tapant (datalist) : le nom seul ne suffit pas a distinguer deux
    clients homonymes, ni a retrouver quelqu'un par son numero. */
const clientLabel = (c: Client) =>
  `${c.name}${c.company ? ` — ${c.company}` : ""} · ${c.reference}${c.phone ? ` · ${c.phone}` : ""}`;

export default function Factures() {
  const { items, chargement, charger } = useTable<Facture>("invoices", "*");
  const { items: clients } = useTable<Client>("customers", "id,name,company,phone,email,country,reference", { col: "name", asc: true });
  const { items: produits } = useTable<Produit>("products", "id,ref,fr_name,price", { col: "ref", asc: true });
  const { items: reglages } = useTable<Reglage>("settings", "key,value", { col: "position", asc: true });

  const [totaux, setTotaux] = useState<Record<string, number>>({});
  const [filtre, setFiltre] = useState("");
  const [devise, setDevise] = useState("");
  const [q, setQ] = useState("");
  const [edite, setEdite] = useState<Partial<Facture> | null>(null);
  const [aSupprimer, setASupprimer] = useState<Facture | null>(null);

  const reg = useMemo(() => Object.fromEntries(reglages.map((r) => [r.key, r.value])), [reglages]);
  const prefixe = reg["facture.prefixe"] || "INV";
  const numero = (f: Facture) => numeroFacture(f.number, prefixe);

  /* Les totaux vivent dans les lignes : on les additionne une fois pour
     toute la liste plutot que de recharger a chaque ligne affichee. */
  useEffect(() => {
    if (!items.length) { setTotaux({}); return; }
    supabase.from("invoice_items").select("invoice_id,rate,qty,discount,discount_type").then(({ data }) => {
      const t: Record<string, number> = {};
      (data ?? []).forEach((l: any) => {
        t[l.invoice_id] = (t[l.invoice_id] ?? 0) + totalLigne(l);
      });
      setTotaux(t);
    });
  }, [items]);

  const t = q.trim().toLowerCase();
  const vus = items.filter((f) => {
    if (filtre && f.status !== filtre) return false;
    if (devise && f.currency !== devise) return false;
    if (!t) return true;
    return [numero(f), f.bill_to, f.bill_phone, f.bill_email].filter(Boolean)
      .join(" ").toLowerCase().includes(t);
  });
  /* Par devise : additionner des factures en USD et en XOF donnerait un
     chiffre qui ne veut rien dire, faute de taux de change fiable. On
     montre donc un solde du par devise plutot qu'un total invente. */
  const duParDevise: Record<string, number> = {};
  items.filter((f) => f.status !== "annulee").forEach((f) => {
    const s = soldeFacture(totaux[f.id] ?? 0, f.paid_amount, f.status);
    if (s > 0) duParDevise[f.currency] = (duParDevise[f.currency] ?? 0) + s;
  });

  return (
    <Shell>
      <div className="head">
        <div>
          <h1>Factures</h1>
          <p>
            {items.length} factures
            {Object.keys(duParDevise).length > 0 && (
              <> · en attente de reglement : {Object.entries(duParDevise)
                .map(([d, s]) => montant(s, d)).join(" · ")}</>
            )}
          </p>
        </div>
        <div className="head__act">
          <div className="search">
            <Ico n="search" s={16} />
            <input placeholder="N°, client, telephone, e-mail…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button className="btn btn--main" onClick={() => setEdite({
            issue_date: new Date().toISOString().slice(0, 10),
            currency: reg["facture.devise"] || "USD",
            status: "brouillon", paid_amount: 0, bill_to: "",
          })}>
            <Ico n="plus" s={16} /> Nouvelle facture
          </button>
        </div>
      </div>

      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={`chip ${!filtre ? "on" : ""}`} onClick={() => setFiltre("")}>
          Toutes ({items.length})
        </button>
        {STATUTS.map((s) => (
          <button key={s.v} className={`chip ${filtre === s.v ? "on" : ""}`}
                  onClick={() => setFiltre(filtre === s.v ? "" : s.v)}>
            {s.l} ({items.filter((f) => f.status === s.v).length})
          </button>
        ))}
      </div>

      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={`chip ${!devise ? "on" : ""}`} onClick={() => setDevise("")}>Toutes devises</button>
        {DEVISES.map((d) => (
          <button key={d.code} className={`chip ${devise === d.code ? "on" : ""}`}
                  onClick={() => setDevise(devise === d.code ? "" : d.code)}>
            {d.code} ({items.filter((f) => f.currency === d.code).length})
          </button>
        ))}
      </div>

      <div className="card">
        <div className="tw">
          {chargement ? <Chargement /> : vus.length === 0 ? (
            <Vide titre="Aucune facture"
                  texte="Etablissez une facture depuis une commande, ou de zero : le modele reprend l'en-tete de la maison."
                  action={<button className="btn btn--main" onClick={() => setEdite({
                    issue_date: new Date().toISOString().slice(0, 10),
                    currency: reg["facture.devise"] || "USD", status: "brouillon", paid_amount: 0, bill_to: "",
                  })}>Creer une facture</button>} />
          ) : (
            <table>
              <thead>
                <tr>
                  <th style={{ width: 90 }}>N°</th><th>Facture a</th><th>Date</th><th>Echeance</th>
                  <th>Total</th><th>Solde du</th><th style={{ width: 165 }}>Statut</th><th style={{ width: 116 }}></th>
                </tr>
              </thead>
              <tbody>
                {vus.map((f) => {
                  const total = totaux[f.id] ?? 0;
                  const solde = soldeFacture(total, f.paid_amount, f.status);
                  return (
                    <tr key={f.id}>
                      <td className="mono">{numero(f)}</td>
                      <td>
                        <strong>{f.bill_to || "—"}</strong>
                        {f.bill_phone && <div className="sub">{f.bill_phone}</div>}
                      </td>
                      <td className="sub">{jour(f.issue_date)}</td>
                      <td className="sub">{jour(f.due_date)}</td>
                      <td className="num">{montant(total, f.currency)}</td>
                      <td className="num"><strong>{montant(solde, f.currency)}</strong></td>
                      <td>
                        <select value={f.status} style={{ padding: "6px 9px", fontSize: ".8rem" }}
                                onChange={async (e) => {
                                  const v = e.target.value;
                                  /* Payee => solde nul : le reste du est encaisse comme un
                                     paiement de plus, pour que l'historique tombe juste. */
                                  if (v === "payee" && solde > 0) {
                                    const { error } = await supabase.from("invoice_payments").insert({
                                      invoice_id: f.id, amount: solde, method: "autre",
                                      paid_on: new Date().toISOString().slice(0, 10),
                                      note: "Solde encaisse en passant la facture a « Payee »",
                                    });
                                    if (error) return toast("Echec : " + error.message, "err");
                                  }
                                  const ok = await majChamp("invoices", f.id, "status", v);
                                  if (ok) { toast("Statut mis a jour."); charger(); }
                                }}>
                          {STATUTS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                        </select>
                      </td>
                      <td>
                        <div className="acts">
                          <button className="btn btn--ghost btn--icon" title="Modifier"
                                  onClick={() => setEdite(f)}><Ico n="pen" s={16} /></button>
                          <a className="btn btn--ghost btn--icon" title="Imprimer / PDF"
                             href={`/factures/${f.id}/imprimer`} target="_blank" rel="noopener">
                            <Ico n="bill" s={16} />
                          </a>
                          <button className="btn btn--ghost btn--icon" title="Supprimer"
                                  onClick={() => setASupprimer(f)}><Ico n="trash" s={16} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {edite && (
        <Editeur facture={edite} clients={clients} produits={produits} prefixe={prefixe}
                 onClose={() => setEdite(null)}
                 onSaved={() => { setEdite(null); charger(); }} />
      )}

      {aSupprimer && (
        <Confirm
          titre={`Supprimer la facture ${numero(aSupprimer)} ?`}
          texte="Elle disparait avec ses lignes. Une facture deja remise a un client devrait plutot etre passee en « annulee »."
          onCancel={() => setASupprimer(null)}
          onOk={async () => {
            if (await supprimer("invoices", aSupprimer.id)) charger();
            setASupprimer(null);
          }}
        />
      )}
    </Shell>
  );
}

/* =========================================================
   L'editeur : entete, lignes, totaux
   ========================================================= */
function Editeur({
  facture, clients, produits, prefixe, onClose, onSaved,
}: {
  facture: Partial<Facture>;
  clients: Client[];
  produits: Produit[];
  prefixe: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Partial<Facture>>({ ...facture });
  const [lignes, setLignes] = useState<LigneForm[]>([]);
  const [paiements, setPaiements] = useState<PaiementForm[]>([]);
  const [paiementsInitiaux, setPaiementsInitiaux] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const set = (k: keyof Facture, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!facture.id) {
      setLignes([{ product_id: null, description: "", rate: 0, qty: 1, discount: 0, discount_type: "percent", position: 0 }]);
      return;
    }
    supabase.from("invoice_items").select("*").eq("invoice_id", facture.id).order("position")
      .then(({ data }) => setLignes(((data as Ligne[]) ?? []).map((l) => ({ ...l, discount_type: l.discount_type || "percent" }))));
    supabase.from("invoice_payments").select("*").eq("invoice_id", facture.id)
      .order("paid_on").order("created_at")
      .then(({ data }) => {
        const p = (data as Paiement[]) ?? [];
        setPaiements(p);
        setPaiementsInitiaux(p.map((x) => x.id!));
      });
  }, [facture.id]);

  /* Les totaux se calculent sur des nombres propres : lignes garde le
     texte tel que tape (voir LigneForm), lignesNum le convertit. */
  const lignesNum = lignes.map((l) => ({ ...l, rate: n(l.rate), qty: n(l.qty), discount: n(l.discount) }));
  const total = totalFacture(lignesNum);
  const paye = Math.round(paiements.reduce((s, p) => s + n(p.amount), 0) * 100) / 100;
  const solde = soldeFacture(total, paye, f.status || "brouillon");
  const devise = f.currency || "USD";

  function majLigne(i: number, patch: Partial<LigneForm>) {
    setLignes((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }

  /* Chaque changement de paiement remet le statut en accord avec ce
     qui est encaisse (partiellement payee, payee...). */
  function changerPaiements(suivants: PaiementForm[]) {
    setPaiements(suivants);
    const cumul = suivants.reduce((s, p) => s + n(p.amount), 0);
    setF((x) => ({ ...x, status: statutSelonPaiements(cumul, total, x.status || "brouillon") }));
  }

  function encaisser() {
    const reste = Math.max(0, Math.round((total - paye) * 100) / 100);
    changerPaiements([...paiements, {
      paid_on: new Date().toISOString().slice(0, 10),
      amount: reste || "", method: "especes", note: "",
    }]);
  }

  /** Payee sans tout avoir encaisse : on propose le reste comme un paiement de plus. */
  function choisirStatut(v: string) {
    const reste = Math.round((total - paye) * 100) / 100;
    if (v === "payee" && reste > 0) {
      setPaiements((p) => [...p, {
        paid_on: new Date().toISOString().slice(0, 10), amount: reste, method: "especes", note: "",
      }]);
    }
    set("status", v);
  }

  /** Tape dans "Facturer a" ou "Telephone" et choisir une suggestion de
      la datalist reprend le client comme choisirClient ; sinon, saisie
      libre normale (nouveau client, cree a l'enregistrement). */
  function saisirIdentifiant(champ: "bill_to" | "bill_phone", v: string) {
    const trouve = clients.find((c) => clientLabel(c) === v);
    if (trouve) { choisirClient(trouve.id); return; }
    set(champ, v);
  }

  /** Reprendre un client de la base remplit l'adresse de facturation. */
  function choisirClient(id: string) {
    const c = clients.find((x) => x.id === id);
    setF((x) => ({
      ...x,
      customer_id: id || null,
      bill_to: c ? (c.company ? `${c.name} — ${c.company}` : c.name) : x.bill_to,
      bill_phone: c?.phone ?? x.bill_phone ?? null,
      bill_email: c?.email ?? x.bill_email ?? null,
      bill_country: c?.country ?? x.bill_country ?? null,
    }));
  }

  /**
   * Rattache la facture a une fiche client, quitte a la creer : c'est
   * ainsi que le repertoire clients se remplit tout seul des la premiere
   * facture, sans passer par l'ecran Clients. On rapproche d'abord sur
   * l'e-mail puis sur le telephone, pour ne pas doubler une fiche
   * existante avec une simple faute de casse.
   */
  async function assurerClient(): Promise<string | null> {
    if (f.customer_id) return f.customer_id;
    const email = f.bill_email?.trim().toLowerCase() || null;
    const tel = f.bill_phone?.trim() || null;
    const telNu = tel ? tel.replace(/[^0-9]/g, "") : "";

    const trouve = clients.find((c) =>
      (email && c.email?.toLowerCase() === email) ||
      (telNu && c.phone && c.phone.replace(/[^0-9]/g, "") === telNu)
    );
    if (trouve) return trouve.id;

    const nom = (f.bill_to || "").trim();
    if (!nom) return null;
    const [nomSeul, societe] = nom.includes(" — ") ? nom.split(" — ").map((s) => s.trim()) : [nom, null];

    const { data, error } = await supabase.from("customers").insert({
      name: nomSeul, company: societe, email, phone: tel,
      country: f.bill_country?.trim() || null, source: "facture",
      notes: "Fiche creee automatiquement depuis une facture.",
    }).select("id").single();
    return !error && data ? data.id : null;
  }

  function choisirProduit(i: number, id: string) {
    const p = produits.find((x) => x.id === id);
    majLigne(i, p
      ? { product_id: p.id, description: `${p.fr_name} (${p.ref})`, rate: Number(p.price ?? 0) }
      : { product_id: null });
  }

  async function valider() {
    if (!f.bill_to?.trim()) return toast("Indiquez a qui la facture est adressee.", "err");
    setEnvoi(true);

    const customerId = await assurerClient();

    const entete = {
      customer_id: customerId,
      order_id: f.order_id || null,
      bill_to: f.bill_to.trim(),
      bill_phone: f.bill_phone || null,
      bill_email: f.bill_email || null,
      bill_address: f.bill_address || null,
      bill_country: f.bill_country || null,
      shipping_address: f.shipping_address || null,
      issue_date: f.issue_date || new Date().toISOString().slice(0, 10),
      due_date: f.due_date || null,
      currency: devise,
      status: statutSelonPaiements(paye, total, f.status || "brouillon"),
      // paid_amount n'est plus ecrit ici : le trigger le tient a jour
      // a partir des paiements enregistres plus bas.
      note: f.note ?? "",
    };

    let id = facture.id;
    if (id) {
      const { error } = await supabase.from("invoices").update(entete).eq("id", id);
      if (error) { setEnvoi(false); return toast("Echec : " + error.message, "err"); }
      await supabase.from("invoice_items").delete().eq("invoice_id", id);
    } else {
      const { data, error } = await supabase.from("invoices").insert(entete).select("id").single();
      if (error || !data) { setEnvoi(false); return toast("Echec : " + (error?.message ?? ""), "err"); }
      id = data.id;
    }

    const utiles = lignes.filter((l) => l.description.trim() || n(l.rate) > 0);
    if (utiles.length) {
      const { error } = await supabase.from("invoice_items").insert(
        utiles.map((l, i) => ({
          invoice_id: id,
          product_id: l.product_id,
          description: l.description || "—",
          rate: n(l.rate),
          qty: n(l.qty) || 1,
          discount: n(l.discount),
          discount_type: l.discount_type || "percent",
          position: i,
        }))
      );
      if (error) { setEnvoi(false); return toast("Lignes refusees : " + error.message, "err"); }
    }

    /* Paiements : on ne recree pas tout l'historique, on retire ceux
       qui ont ete supprimes, on met a jour les autres, on ajoute les
       nouveaux. Un montant vide ou nul est ignore. */
    const valables = paiements.filter((p) => n(p.amount) > 0);
    const gardes = new Set(valables.filter((p) => p.id).map((p) => p.id!));
    const retires = paiementsInitiaux.filter((x) => !gardes.has(x));
    const ligneP = (p: PaiementForm) => ({
      invoice_id: id, paid_on: p.paid_on || new Date().toISOString().slice(0, 10),
      amount: n(p.amount), method: p.method || "especes", note: p.note?.trim() ?? "",
    });
    if (retires.length) {
      const { error } = await supabase.from("invoice_payments").delete().in("id", retires);
      if (error) { setEnvoi(false); return toast("Paiements refuses : " + error.message, "err"); }
    }
    for (const p of valables.filter((x) => x.id)) {
      const { error } = await supabase.from("invoice_payments").update(ligneP(p)).eq("id", p.id!);
      if (error) { setEnvoi(false); return toast("Paiements refuses : " + error.message, "err"); }
    }
    const nouveaux = valables.filter((x) => !x.id);
    if (nouveaux.length) {
      const { error } = await supabase.from("invoice_payments").insert(nouveaux.map(ligneP));
      if (error) { setEnvoi(false); return toast("Paiements refuses : " + error.message, "err"); }
    }

    setEnvoi(false);
    toast(facture.id ? "Facture mise a jour." : "Facture creee.");
    onSaved();
  }

  return (
    <Modal
      titre={facture.id ? `Facture ${numeroFacture(facture.number!, prefixe)}` : "Nouvelle facture"}
      sous="Le modele imprime reprend l'en-tete des Reglages."
      taille="wide"
      onClose={onClose}
      pied={
        <>
          <div className="left" style={{ fontSize: ".9rem" }}>
            Total <strong style={{ fontSize: "1.05rem" }}>{montant(total, devise)}</strong>
            {" · "}Solde du <strong style={{ color: solde > 0 ? "var(--err)" : "var(--ok)" }}>{montant(solde, devise)}</strong>
          </div>
          {facture.id && (
            <a className="btn" href={`/factures/${facture.id}/imprimer`} target="_blank" rel="noopener">
              <Ico n="bill" s={16} /> Imprimer
            </a>
          )}
          <button className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn--main" onClick={valider} disabled={envoi}>
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </button>
        </>
      }
    >
      <datalist id="clients-datalist">
        {clients.map((c) => <option key={c.id} value={clientLabel(c)} />)}
      </datalist>

      <div className="row">
        <Champ label="Client de la base" aide="Facultatif : remplit l'adresse de facturation.">
          <select value={f.customer_id ?? ""} onChange={(e) => choisirClient(e.target.value)}>
            <option value="">— saisie libre —</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.reference} · {c.name}{c.company ? ` — ${c.company}` : ""}</option>
            ))}
          </select>
        </Champ>
        <Champ label="Facturer a" aide="Tapez un nom : les clients de la base s'y proposent.">
          <input list="clients-datalist" value={f.bill_to ?? ""}
                 onChange={(e) => saisirIdentifiant("bill_to", e.target.value)} />
        </Champ>
      </div>

      <div className="row--3" style={{ display: "grid", gap: 12 }}>
        <Champ label="Telephone">
          <input list="clients-datalist" value={f.bill_phone ?? ""}
                 onChange={(e) => saisirIdentifiant("bill_phone", e.target.value)} />
        </Champ>
        <Champ label="E-mail">
          <input value={f.bill_email ?? ""} onChange={(e) => set("bill_email", e.target.value)} />
        </Champ>
        <Champ label="Pays / Country">
          <input value={f.bill_country ?? ""} onChange={(e) => set("bill_country", e.target.value)} />
        </Champ>
      </div>

      <div className="row" style={{ marginBottom: 12 }}>
        <Champ label="Adresse">
          <input value={f.bill_address ?? ""} onChange={(e) => set("bill_address", e.target.value)} />
        </Champ>
        <Champ label="Adresse de livraison / Shipping address" aide="Si differente de l'adresse ci-dessus.">
          <input value={f.shipping_address ?? ""} onChange={(e) => set("shipping_address", e.target.value)} />
        </Champ>
      </div>

      <div className="row--3" style={{ display: "grid", gap: 12 }}>
        <Champ label="Date">
          <input type="date" value={f.issue_date ?? ""} onChange={(e) => set("issue_date", e.target.value)} />
        </Champ>
        <Champ label="Echeance">
          <input type="date" value={f.due_date ?? ""} onChange={(e) => set("due_date", e.target.value || null)} />
        </Champ>
        <Champ label="Devise">
          <select value={devise} onChange={(e) => set("currency", e.target.value)}>
            {DEVISES.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
          </select>
        </Champ>
      </div>

      {/* ---------- les lignes ---------- */}
      <div className="section-t" style={{ marginTop: 6 }}>Lignes de la facture</div>
      <div className="tw" style={{ border: "1px solid var(--line-2)", borderRadius: "var(--r-m)", marginBottom: 12 }}>
        <table>
          <thead>
            <tr>
              <th>Designation</th>
              <th style={{ width: 108 }}>Prix unit.</th>
              <th style={{ width: 78 }}>Qte</th>
              <th style={{ width: 128 }}>Remise</th>
              <th style={{ width: 116 }}>Montant</th>
              <th style={{ width: 44 }}></th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.product_id ?? ""} onChange={(e) => choisirProduit(i, e.target.value)}
                          style={{ fontSize: ".78rem", marginBottom: 5 }}>
                    <option value="">— saisie libre —</option>
                    {produits.map((p) => <option key={p.id} value={p.id}>{p.ref} · {p.fr_name}</option>)}
                  </select>
                  <input value={l.description} placeholder="Designation sur la facture"
                         style={{ fontSize: ".82rem" }}
                         onChange={(e) => majLigne(i, { description: e.target.value })} />
                </td>
                <td>
                  <input className="num" inputMode="decimal" value={l.rate}
                         style={{ padding: "6px 8px", fontSize: ".82rem" }}
                         onChange={(e) => majLigne(i, { rate: e.target.value.replace(",", ".") })} />
                </td>
                <td>
                  <input className="num" inputMode="decimal" value={l.qty}
                         style={{ padding: "6px 8px", fontSize: ".82rem" }}
                         onChange={(e) => majLigne(i, { qty: e.target.value.replace(",", ".") })} />
                </td>
                <td>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input className="num" inputMode="decimal" value={l.discount}
                           style={{ padding: "6px 8px", fontSize: ".82rem", flex: 1 }}
                           onChange={(e) => majLigne(i, { discount: e.target.value.replace(",", ".") })} />
                    <select value={l.discount_type || "percent"}
                            style={{ padding: "6px 4px", fontSize: ".74rem", width: 46 }}
                            title="Pourcentage ou montant retire"
                            onChange={(e) => majLigne(i, { discount_type: e.target.value as Ligne["discount_type"] })}>
                      <option value="percent">%</option>
                      <option value="amount">{devise}</option>
                    </select>
                  </div>
                </td>
                <td className="num">
                  <strong>{montant(totalLigne(lignesNum[i]), devise)}</strong>
                  {n(l.discount) > 0 && (
                    <div className="sub" style={{ color: "var(--err)" }}>
                      −{montant(remiseLigne(lignesNum[i]), devise)}
                    </div>
                  )}
                </td>
                <td>
                  <button className="btn btn--ghost btn--icon" title="Retirer"
                          onClick={() => setLignes((x) => x.filter((_, j) => j !== i))}>
                    <Ico n="x" s={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn btn--sm"
              onClick={() => setLignes((l) => [...l, { product_id: null, description: "", rate: 0, qty: 1, discount: 0, discount_type: "percent", position: l.length }])}>
        <Ico n="plus" s={15} /> Ajouter une ligne
      </button>

      {/* ---------- les paiements ---------- */}
      <div className="section-t" style={{ marginTop: 22 }}>Paiements</div>
      {paiements.length === 0 ? (
        <p className="sub" style={{ margin: "0 0 10px" }}>
          Aucun paiement encaisse. Le client peut regler en plusieurs fois : ajoutez chaque versement.
        </p>
      ) : (
        <div style={{ display: "grid", gap: 10, marginBottom: 10 }}>
          {paiements.map((p, i) => (
            <div key={p.id ?? `nouveau-${i}`}
                 style={{ border: "1px solid var(--line-2)", borderRadius: "var(--r-m)", padding: "10px 12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <strong style={{ fontSize: ".82rem" }}>Paiement {i + 1}</strong>
                <button className="btn btn--ghost btn--icon" title="Retirer ce paiement"
                        onClick={() => changerPaiements(paiements.filter((_, j) => j !== i))}>
                  <Ico n="trash" s={15} />
                </button>
              </div>
              <div className="row--3" style={{ display: "grid", gap: 10 }}>
                <Champ label="Date">
                  <input type="date" value={p.paid_on}
                         onChange={(e) => setPaiements((x) => x.map((y, j) => j === i ? { ...y, paid_on: e.target.value } : y))} />
                </Champ>
                <Champ label={`Montant (${devise})`}>
                  <input className="num" inputMode="decimal" value={p.amount}
                         onChange={(e) => changerPaiements(paiements.map((y, j) => j === i ? { ...y, amount: e.target.value.replace(",", ".") } : y))} />
                </Champ>
                <Champ label="Mode de paiement">
                  <select value={p.method}
                          onChange={(e) => setPaiements((x) => x.map((y, j) => j === i ? { ...y, method: e.target.value } : y))}>
                    {MODES_PAIEMENT.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}
                  </select>
                </Champ>
              </div>
              <Champ label="Note (facultatif)">
                <input value={p.note} placeholder="Ex. : verse par son frere, recu n° 12…"
                       onChange={(e) => setPaiements((x) => x.map((y, j) => j === i ? { ...y, note: e.target.value } : y))} />
              </Champ>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <button className="btn btn--sm" onClick={encaisser}>
          <Ico n="plus" s={15} /> Encaisser un paiement
        </button>
        <span className="sub">
          Deja regle <strong>{montant(paye, devise)}</strong> · reste <strong>{montant(Math.max(0, total - paye), devise)}</strong>
        </span>
      </div>

      <div className="row" style={{ marginTop: 18 }}>
        <Champ label="Statut" aide="Se met a jour seul selon les paiements encaisses.">
          <select value={f.status ?? "brouillon"} onChange={(e) => choisirStatut(e.target.value)}>
            {STATUTS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
          </select>
        </Champ>
      </div>

      <Champ label="Note" aide="Apparait en bas de la facture imprimee.">
        <textarea value={f.note ?? ""} onChange={(e) => set("note", e.target.value)} />
      </Champ>

      {f.status && <span className={`tag tag--${st(f.status)?.t ?? "mute"}`}>{st(f.status)?.l}</span>}
    </Modal>
  );
}
