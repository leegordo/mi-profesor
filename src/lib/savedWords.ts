// Saving words from the translator into the learner's active notes so the
// AI session quizzes on them. There is no separate "quiz" store — the
// session reads `notes.structured_md` (see Session.tsx / chat edge fn), so a
// saved word is just a new entry appended to the active note under a managed
// "Palabras del traductor" section.

import { supabase } from '@/lib/supabase'
import type { Direction } from '@/lib/vocabulary'

const SECTION_HEADING = '## Palabras del traductor'
const SECTION_INTRO =
  'Vocabulario que el estudiante guardó desde el traductor. Inclúyelo en los ejercicios de la sesión.'

export type AddResult = 'added' | 'duplicate' | 'error'

/** Resolve the input/output of a translation into a fixed es/en pair,
 *  regardless of which direction the user was translating. */
export function wordPair(
  input: string,
  translation: string,
  direction: Direction,
): { es: string; en: string } {
  const a = input.trim()
  const b = translation.trim()
  return direction === 'en-es' ? { en: a, es: b } : { es: a, en: b }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function entryLine(es: string, en: string): string {
  return `- **${es}** — ${en}`
}

/**
 * Return `md` with the es/en pair inserted under the managed section,
 * creating the section if it's missing. Returns `null` when the Spanish word
 * is already saved, so callers can report a duplicate instead of writing.
 */
export function withWord(md: string, es: string, en: string): string | null {
  const entry = entryLine(es, en)
  const headingIdx = md.indexOf(SECTION_HEADING)

  if (headingIdx === -1) {
    const prefix = md.trim() ? `${md.trimEnd()}\n\n` : ''
    return `${prefix}${SECTION_HEADING}\n\n${SECTION_INTRO}\n\n${entry}\n`
  }

  // The managed section runs from its heading to the next "# "/"## " or EOF.
  const bodyStart = headingIdx + SECTION_HEADING.length
  const nextRel = md.slice(bodyStart).search(/\n#{1,2} /)
  const sectionEnd = nextRel === -1 ? md.length : bodyStart + nextRel
  const section = md.slice(headingIdx, sectionEnd)

  // Dedup on the Spanish word so re-looking-up a saved word is a no-op.
  const dupe = new RegExp(`\\*\\*\\s*${escapeRegExp(es)}\\s*\\*\\*`, 'i')
  if (dupe.test(section)) return null

  const insertion = `${section.trimEnd()}\n${entry}\n`
  return md.slice(0, headingIdx) + insertion + md.slice(sectionEnd)
}

/**
 * Append a translated word to the active note's structured markdown so it
 * shows up in future session exercises. If there's no active note yet, a
 * dedicated one is created and activated so sessions have something to read.
 */
export async function addWordToQuizzes(
  input: string,
  translation: string,
  direction: Direction,
): Promise<AddResult> {
  const { es, en } = wordPair(input, translation, direction)
  if (!es || !en) return 'error'

  try {
    const { data: active, error } = await supabase
      .from('notes')
      .select('id, structured_md')
      .eq('is_active', true)
      .maybeSingle()
    if (error) throw error

    if (active) {
      const next = withWord(active.structured_md ?? '', es, en)
      if (next === null) return 'duplicate'
      const { error: upErr } = await supabase
        .from('notes')
        .update({ structured_md: next })
        .eq('id', active.id)
      if (upErr) throw upErr
      return 'added'
    }

    // No active notes — seed a dedicated note so the session has material.
    const md = withWord('', es, en)
    const { error: insErr } = await supabase.from('notes').insert({
      raw_text: '',
      structured_md: md,
      is_active: true,
    })
    if (insErr) throw insErr
    return 'added'
  } catch {
    return 'error'
  }
}
