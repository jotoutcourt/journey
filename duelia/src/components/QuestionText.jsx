// Énoncé d'une question.
// - Si l'énoncé se termine par un drapeau (émoji), on l'affiche en grand dessous.
// - Si l'énoncé se termine par [photo:/animaux/xxx.webp], on affiche la photo (avec son crédit).
import { CREDITS } from '../data/extra/quel-animal.js'

const FLAG = /\s*([\u{1F1E6}-\u{1F1FF}]{2})\s*$/u
const PHOTO = /\s*\[photo:(\/(?:animaux|logos|pokemon)\/[a-z0-9-]+\.webp)\]\s*$/

// Pokémon masqué (silhouette, zoom, flou, pixels) : l'image entière apparaît à la correction
const HIDDEN = /^(\/pokemon\/[a-z0-9-]+?)-(ombre|zoom|flou|pix)\.webp$/

export default function QuestionText({ text = '', reveal = false }) {
  const p = text.match(PHOTO)
  if (p) {
    const h = p[1].match(HIDDEN)
    const src = h && reveal ? h[1] + '.webp' : p[1]
    const credit = CREDITS[p[1]]
    const logo = p[1].startsWith('/logos/')
    const poke = p[1].startsWith('/pokemon/')
    return <>
      {text.slice(0, p.index)}
      <span className={`q-photo ${logo ? 'q-logo' : ''} ${poke ? 'q-poke' : ''} ${h && reveal ? 'q-unmask' : ''}`}>
        <img key={src} src={src} alt={logo ? 'Logo à deviner' : poke ? 'Pokémon à deviner' : 'Photo de l\'animal à deviner'} draggable="false" />
        {credit && <small>📷 {credit}</small>}
        {poke && <small>Sprite : Tyradex · © Nintendo / Game Freak / The Pokémon Company</small>}
      </span>
    </>
  }
  const m = text.match(FLAG)
  if (!m) return text
  return <>{text.slice(0, m.index)}<span className="q-flag" role="img" aria-label="drapeau">{m[1]}</span></>
}
