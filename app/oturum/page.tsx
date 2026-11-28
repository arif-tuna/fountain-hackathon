"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { supabase } from "@/lib/supabase"
import { MODLAR, Mod } from "@/lib/modlar"
import { Kamera, Olay } from "@/vision/kamera"

type Durum = "secim" | "yukleniyor" | "calisiyor" | "bitti"

const UYARI: Record<Olay["tur"], string> = {
  telefon: "📱 Telefon görünüyor. Kaldır ve soruya dön!",
  masadan_kalkti: "🚶 Masadan kalktın! Süre işlemeye devam ediyor.",
  yuz_kayip: "👀 Yüzün 4 saniyedir ekranda görünmüyor.",
  yana_bakti: "↔️ Başın 7 saniyedir yana dönük. Sorulara dön!",
  bas_hareketi: "↕️ Başını sık sık aşağı yukarı oynatıyorsun. Odaklan!",
}

const dk = (sn: number) =>
  `${String(Math.floor(sn / 60)).padStart(2, "0")}:${String(sn % 60).padStart(2, "0")}`

function bip() {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    osc.frequency.value = 880
    osc.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.3)
  } catch {
    // ses çalmazsa sorun değil
  }
}

export default function OturumSayfasi() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const kameraRef = useRef<Kamera | null>(null)
  const oturumIdRef = useRef<string | null>(null)
  const baslangicRef = useRef(0)
  const sonSoruRef = useRef(0)
  const soruNoRef = useRef(0)
  const uyariTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [secili, setSecili] = useState<Mod | null>(null)
  const [durum, setDurum] = useState<Durum>("secim")
  const [gecen, setGecen] = useState(0)
  const [uyari, setUyari] = useState("")
  const [hata, setHata] = useState("")

  // Süre sayacı: hedef geçse bile durmaz
  useEffect(() => {
    if (durum !== "calisiyor") return
    const t = setInterval(
      () => setGecen(Math.floor((Date.now() - baslangicRef.current) / 1000)),
      1000
    )
    return () => clearInterval(t)
  }, [durum])

  useEffect(() => () => kameraRef.current?.durdur(), [])

  const hedefSn = secili?.dk ? secili.dk * 60 : null
  const sureGecti = durum === "calisiyor" && hedefSn !== null && gecen >= hedefSn
  const asim = sureGecti && hedefSn !== null ? gecen - hedefSn : 0
  const kalan = hedefSn !== null ? Math.max(hedefSn - gecen, 0) : null

  useEffect(() => {
    if (sureGecti) bip()
  }, [sureGecti])

  function uyariGoster(mesaj: string) {
    setUyari(mesaj)
    bip()
    if (uyariTimerRef.current) clearTimeout(uyariTimerRef.current)
    uyariTimerRef.current = setTimeout(() => setUyari(""), 6000)
  }

  async function baslat() {
    if (!secili) return
    setHata("")
    setDurum("yukleniyor")
    try {
      const { data: liste } = await supabase.from("ogrenciler").select("id").limit(1)
      let ogrenciId = liste?.[0]?.id as string | undefined
      if (!ogrenciId) {
        const { data, error } = await supabase
          .from("ogrenciler")
          .insert({ ad: "Demo Öğrenci" })
          .select("id")
          .single()
        if (error) throw error
        ogrenciId = data.id
      }

      const { data: oturum, error } = await supabase
        .from("oturumlar")
        .insert({ ogrenci_id: ogrenciId, mod: secili.id, hedef_dk: secili.dk })
        .select("id")
        .single()
      if (error) throw error
      oturumIdRef.current = oturum.id

      // Olaylar ekranda listelenmez: sadece uyarı verilir ve veritabanına yazılır
      const kamera = new Kamera(videoRef.current!, async (olay) => {
        uyariGoster(UYARI[olay.tur])
        await supabase
          .from("olaylar")
          .insert({ oturum_id: oturumIdRef.current, saniye: olay.saniye, tur: olay.tur })
      })
      await kamera.baslat()
      kameraRef.current = kamera

      baslangicRef.current = Date.now()
      sonSoruRef.current = Date.now()
      soruNoRef.current = 0
      setGecen(0)
      setUyari("")
      setDurum("calisiyor")
    } catch (e) {
      setHata((e as { message?: string }).message ?? String(e))
      setDurum("secim")
    }
  }

  async function soruBitti() {
    const simdi = Date.now()
    const sure = Math.round((simdi - sonSoruRef.current) / 1000)
    sonSoruRef.current = simdi
    soruNoRef.current += 1
    await supabase
      .from("sorular")
      .insert({ oturum_id: oturumIdRef.current, soru_no: soruNoRef.current, sure_sn: sure })
  }

  async function bitir() {
    kameraRef.current?.durdur()
    kameraRef.current = null
    await supabase
      .from("oturumlar")
      .update({ bitis: new Date().toISOString() })
      .eq("id", oturumIdRef.current)
    setUyari("")
    setDurum("bitti")
  }

  function yeniOturum() {
    setSecili(null)
    setGecen(0)
    setUyari("")
    setDurum("secim")
  }

  const baslik = secili
    ? secili.dk
      ? `${secili.ad} · ${secili.soru} soru / ${secili.dk} dk`
      : secili.ad
    : ""

  return (
    <main style={{ padding: 32, maxWidth: 720, margin: "0 auto", fontFamily: "sans-serif" }}>
      {/* Seçim ekranı */}
      {durum === "secim" && (
        <>
          <h1>Ne çalışacaksın?</h1>
          <p style={{ opacity: 0.7 }}>Bir seçenek seç, sonra oturumu başlat.</p>
          {hata && <p style={{ color: "crimson" }}>Hata: {hata}</p>}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: 12,
              marginTop: 16,
            }}
          >
            {MODLAR.map((m) => (
              <button
                key={m.id}
                onClick={() => setSecili(m)}
                style={{
                  padding: 20,
                  borderRadius: 12,
                  border: secili?.id === m.id ? "2px solid #f59e0b" : "1px solid #444",
                  background: secili?.id === m.id ? "#2a2110" : "#1a1a1a",
                  color: "white",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontSize: 18, fontWeight: 700 }}>{m.ad}</div>
                {m.dk && (
                  <div style={{ opacity: 0.7, marginTop: 4 }}>
                    {m.soru} soru · {m.dk} dk
                  </div>
                )}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 24 }}>
            <button onClick={baslat} disabled={!secili} style={{ padding: "12px 24px", fontSize: 16 }}>
              Oturumu başlat
            </button>
          </div>
        </>
      )}

      {/* Oturum ekranı: video her zaman sayfada kalır, sadece gizlenir */}
      <div style={{ display: durum === "secim" ? "none" : "block" }}>
        <h1>{baslik}</h1>

        {sureGecti && (
          <div
            style={{
              background: "#b91c1c",
              color: "white",
              padding: "12px 16px",
              borderRadius: 8,
              marginBottom: 16,
              fontWeight: 700,
            }}
          >
            ⏰ Süreyi geçtiniz! (+{dk(asim)})
          </div>
        )}

        {uyari && (
          <div
            style={{
              background: "#b45309",
              color: "white",
              padding: "12px 16px",
              borderRadius: 8,
              marginBottom: 16,
              fontWeight: 600,
            }}
          >
            {uyari}
          </div>
        )}

        <video
          ref={videoRef}
          muted
          playsInline
          style={{ width: 320, borderRadius: 12, background: "#000", transform: "scaleX(-1)" }}
        />

        <p style={{ fontSize: 40, margin: "16px 0 4px" }}>{dk(gecen)}</p>
        {kalan !== null && durum === "calisiyor" && !sureGecti && (
          <p style={{ margin: 0, opacity: 0.7 }}>Kalan: {dk(kalan)}</p>
        )}

        <div style={{ display: "flex", gap: 12, margin: "16px 0", alignItems: "center", flexWrap: "wrap" }}>
          {durum === "yukleniyor" && <button disabled>Kamera ve modeller yükleniyor...</button>}
          {durum === "calisiyor" && (
            <>
              <button onClick={bitir}>Oturumu bitir</button>
            </>
          )}
          {durum === "bitti" && (
            <>
              <span>Oturum kaydedildi.</span>
              <Link href="/rapor">Raporumu gör →</Link>
              <button onClick={yeniOturum}>Yeni oturum</button>
            </>
          )}
        </div>

        {hata && <p style={{ color: "crimson" }}>Hata: {hata}</p>}
      </div>
    </main>
  )
}