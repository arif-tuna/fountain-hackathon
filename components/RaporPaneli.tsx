"use client"

import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import { MODLAR } from "@/lib/modlar"
import { analizEt, OLAY_ETIKET, OlayKaydi, OturumKaydi, SoruKaydi } from "@/lib/analiz"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export type Rol = "ogrenci" | "koc" | "veli"

const BASLIK: Record<Rol, string> = {
  ogrenci: "Raporum",
  koc: "Koç paneli",
  veli: "Veli bilgilendirme",
}
const ALT: Record<Rol, string> = {
  ogrenci: "Oturumların önce sana görünür. Koçunla ve velinle paylaşmak senin kararın.",
  koc: "Öğrencinin seninle paylaştığı oturumlar.",
  veli: "Öğrencinin sizinle paylaştığı oturumların özeti.",
}

const kart = {
  background: "#1a1a1a",
  color: "white",
  borderRadius: 12,
  padding: 16,
  border: "1px solid #333",
} as const

const modAdi = (id: string) => MODLAR.find((m) => m.id === id)?.ad ?? id
const dk = (sn: number) =>
  `${String(Math.floor(sn / 60)).padStart(2, "0")}:${String(sn % 60).padStart(2, "0")}`
const tarih = (s: string) =>
  new Date(s).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

export default function RaporPaneli({ rol }: { rol: Rol }) {
  const [oturumlar, setOturumlar] = useState<OturumKaydi[]>([])
  const [secili, setSecili] = useState<OturumKaydi | null>(null)
  const [olaylar, setOlaylar] = useState<OlayKaydi[]>([])
  const [sorular, setSorular] = useState<SoruKaydi[]>([])
  const [yukleniyor, setYukleniyor] = useState(true)
  const [hata, setHata] = useState("")

  useEffect(() => {
    async function yukle() {
      let q = supabase
        .from("oturumlar")
        .select("*")
        .not("bitis", "is", null)
        .order("baslangic", { ascending: false })
        .limit(20)
      if (rol !== "ogrenci") q = q.eq("paylasildi", true)
      const { data, error } = await q
      if (error) setHata(error.message)
      else {
        const liste = (data ?? []) as OturumKaydi[]
        setOturumlar(liste)
        setSecili(liste[0] ?? null)
      }
      setYukleniyor(false)
    }
    yukle()
  }, [rol])

  useEffect(() => {
    if (!secili) return
    const id = secili.id
    async function yukle() {
      const [o, s] = await Promise.all([
        supabase.from("olaylar").select("saniye,tur").eq("oturum_id", id).order("saniye"),
        supabase.from("sorular").select("soru_no,sure_sn").eq("oturum_id", id).order("soru_no"),
      ])
      setOlaylar((o.data ?? []) as OlayKaydi[])
      setSorular((s.data ?? []) as SoruKaydi[])
    }
    yukle()
  }, [secili?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function paylasimiDegistir() {
    if (!secili) return
    const yeni = !secili.paylasildi
    const { error } = await supabase.from("oturumlar").update({ paylasildi: yeni }).eq("id", secili.id)
    if (error) {
      setHata(error.message)
      return
    }
    const guncel = { ...secili, paylasildi: yeni }
    setSecili(guncel)
    setOturumlar((l) => l.map((o) => (o.id === guncel.id ? guncel : o)))
  }

  const a = secili ? analizEt(secili, olaylar, sorular) : null

  return (
    <main style={{ padding: 32, maxWidth: 900, margin: "0 auto", fontFamily: "sans-serif" }}>
      <h1>{BASLIK[rol]}</h1>
      <p style={{ opacity: 0.7 }}>{ALT[rol]}</p>
      {hata && <p style={{ color: "crimson" }}>Hata: {hata}</p>}
      {yukleniyor && <p>Yükleniyor...</p>}
      {!yukleniyor && oturumlar.length === 0 && (
        <p>{rol === "ogrenci" ? "Henüz tamamlanmış oturum yok." : "Henüz paylaşılmış oturum yok."}</p>
      )}

      {oturumlar.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "16px 0" }}>
          {oturumlar.map((o) => (
            <button
              key={o.id}
              onClick={() => setSecili(o)}
              style={{
                padding: "8px 12px",
                borderRadius: 8,
                border: secili?.id === o.id ? "2px solid #f59e0b" : "1px solid #444",
                background: "#1a1a1a",
                color: "white",
                cursor: "pointer",
              }}
            >
              {modAdi(o.mod)} · {tarih(o.baslangic)}
            </button>
          ))}
        </div>
      )}

      {secili && a && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
            <div style={kart}>
              <div style={{ opacity: 0.6 }}>Süre</div>
              <div style={{ fontSize: 28 }}>{dk(a.toplamSn)}</div>
            </div>
            <div style={kart}>
              <div style={{ opacity: 0.6 }}>Hedef</div>
              <div style={{ fontSize: 28 }}>{secili.hedef_dk ? `${secili.hedef_dk} dk` : "—"}</div>
            </div>
            <div style={kart}>
              <div style={{ opacity: 0.6 }}>Dikkat uyarısı</div>
              <div style={{ fontSize: 28 }}>{a.toplamOlay}</div>
            </div>
            <div style={kart}>
              <div style={{ opacity: 0.6 }}>Kırılma noktası</div>
              <div style={{ fontSize: 28 }}>{!a.yeterli ? "Veri az" : a.kirilmaDk === null ? "Yok" : `${a.kirilmaDk}. dk`}</div>
            </div>
          </div>

          <div style={{ ...kart, marginTop: 16 }}>
            <strong>Özet</strong>
            <p style={{ margin: "8px 0 0" }}>{a.ozetCumle}</p>
          </div>

          {rol !== "veli" && (
            <div style={{ ...kart, marginTop: 16 }}>
              <strong>Kondisyon grafiği</strong>
              <p style={{ opacity: 0.6, margin: "4px 0 12px" }}>5 dakikalık bloklarda dikkat uyarısı sayısı</p>
              <div style={{ width: "100%", height: 220 }}>
                <ResponsiveContainer>
                  <BarChart data={a.bloklar}>
                    <CartesianGrid stroke="#333" vertical={false} />
                    <XAxis dataKey="blok" stroke="#aaa" />
                    <YAxis allowDecimals={false} stroke="#aaa" />
                    <Tooltip contentStyle={{ background: "#111", border: "1px solid #444" }} />
                    <Bar dataKey="olay" name="Uyarı" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div style={{ ...kart, marginTop: 16 }}>
            <strong>Uyarı türleri</strong>
            {a.toplamOlay === 0 && <p style={{ margin: "8px 0 0" }}>Hiç uyarı yok. 👏</p>}
            <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
              {Object.entries(a.sayilar).map(([tur, n]) => (
                <li key={tur}>
                  {OLAY_ETIKET[tur] ?? tur}: {n}
                </li>
              ))}
            </ul>
          </div>

          {rol !== "veli" && (
            <div style={{ ...kart, marginTop: 16, borderColor: "#f59e0b" }}>
              <strong>{rol === "koc" ? "Koç için öneri" : "Sana öneri"}</strong>
              <p style={{ margin: "8px 0 0" }}>{a.oneri}</p>
            </div>
          )}

          {rol === "koc" && (
            <>
              {a.soruOzet && (
                <div style={{ ...kart, marginTop: 16 }}>
                  <strong>Soru başı süre</strong>
                  <p style={{ margin: "8px 0 0" }}>{a.soruOzet}</p>
                </div>
              )}
              <div style={{ ...kart, marginTop: 16 }}>
                <strong>Zaman çizelgesi</strong>
                {olaylar.length === 0 && <p style={{ margin: "8px 0 0" }}>Kayıtlı olay yok.</p>}
                <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
                  {olaylar.map((o, i) => (
                    <li key={i}>
                      {dk(o.saniye)} · {OLAY_ETIKET[o.tur] ?? o.tur}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}

          {rol === "ogrenci" && (
            <div style={{ ...kart, marginTop: 16 }}>
              <strong>Paylaşım</strong>
              <p style={{ margin: "8px 0 12px", opacity: 0.8 }}>
                {secili.paylasildi
                  ? "Bu oturum koçun ve velin tarafından görülebiliyor."
                  : "Bu oturumu şu an sadece sen görüyorsun."}
              </p>
              <button onClick={paylasimiDegistir}>
                {secili.paylasildi ? "Paylaşımı kapat" : "Koçumla ve velimle paylaş"}
              </button>
            </div>
          )}
        </>
      )}
    </main>
  )
}