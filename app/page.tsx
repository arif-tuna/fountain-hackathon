import Link from "next/link"

export default function Ana() {
  return (
    <main style={{ padding: 32, maxWidth: 480, margin: "0 auto", fontFamily: "sans-serif" }}>
      <h1>Focess</h1>
      <p style={{ opacity: 0.7 }}>Focus to Success</p>
      <ul style={{ lineHeight: 2.2, fontSize: 18 }}>
        <li><Link href="/oturum">Öğrenci: çalışma oturumu</Link></li>
        <li><Link href="/rapor">Öğrenci: raporum</Link></li>
        <li><Link href="/koc">Koç paneli</Link></li>
        <li><Link href="/veli">Veli ekranı</Link></li>
      </ul>
    </main>
  )
}