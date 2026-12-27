/**
 * Multi-view renderer projecting one {@link CourseState} event stream into four
 * alternative study modes alongside the main Theater view:
 * - `notes`: unified Markdown + KaTeX reading sheet with one-click copy & export
 * - `mindmap`: panoramic concept graph synthesized over the course's structure
 * - `audio`: dual-voice Podcast Player view with speaker badges & click-to-seek
 * - `flashcards`: instant practice-cards review deck with Anki CSV export
 * @module @deepseek-ai/dsh-course/client/stage/CourseMultiView
 */

import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button,
  IconCheckOutlineRegular,
  IconCopyOutlineRegular,
  IconDeliverDocRegular,
  IconDownloadOutlineRegular,
  IconLayersOutlineRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconSpeakerOutlineRegular,
  ImageLightbox,
  MarkdownText,
  type MarkdownLabels,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  buildCourseFlashcardsWidgetSpec,
  exportCourseMarkdown,
  synthesizeCourseMindmapSpec,
  type CourseStudyCard,
} from '../../export.ts'
import type {
  BeatSpeaker,
  CourseExportFormat,
  CourseStageViewMode,
  CourseState,
  QaAnchor,
  WidgetStageModule,
} from '../../types.ts'
import type { WidgetActionEvent } from '../../widget-protocol.ts'
import type { CourseLocaleKey, NS } from '../locales.ts'
import { WidgetRegistry } from '../widgets/WidgetRegistry.tsx'
import { useStageMarkdownAndLightboxLabels } from './stage-shared.ts'
import css from './CourseMultiView.module.css'

type NotesSegment =
  | { readonly kind: 'markdown'; readonly text: string }
  | { readonly kind: 'image'; readonly alt: string; readonly src: string }
  | { readonly kind: 'remote-image'; readonly alt: string; readonly src: string }

function isImmediateInlineImage(src: string): boolean {
  const trimmed = src.trim()
  return /^data:image\/[a-z0-9.+-]+(?:;[^,\s]+)*,/i.test(trimmed)
    || /^blob:/i.test(trimmed)
}

function isRemoteHttpImage(src: string): boolean {
  return /^https?:\/\//i.test(src.trim())
}

function extractMarkdownImageDestination(rawTarget: string): string {
  const trimmed = rawTarget.trim()
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>')
    if (close > 1) return trimmed.slice(1, close).trim()
  }
  const spaceIdx = trimmed.search(/\s/)
  return spaceIdx > 0 ? trimmed.slice(0, spaceIdx) : trimmed
}

function collectRemoteReferenceDefinitions(markdown: string): ReadonlyMap<string, string> {
  const defs = new Map<string, string>()
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let inFence = false
  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^\s*\[([^\]]+)\]:\s*<?(https?:\/\/[^\s>]+)>?(?:\s+.*)?$/i.exec(line)
    const label = match?.[1]
    const url = match?.[2]
    if (label !== undefined && url !== undefined) {
      defs.set(label.trim().toLowerCase(), url.trim())
    }
  }
  return defs
}

function splitNotesMarkdownImages(markdown: string): readonly NotesSegment[] {
  const remoteDefs = collectRemoteReferenceDefinitions(markdown)
  const segments: NotesSegment[] = []
  const pushMarkdown = (chunk: string) => {
    if (chunk.length === 0) return
    const prev = segments[segments.length - 1]
    if (prev !== undefined && prev.kind === 'markdown') {
      segments[segments.length - 1] = { kind: 'markdown', text: `${prev.text}${chunk}` }
    } else {
      segments.push({ kind: 'markdown', text: chunk })
    }
  }

  // Walk line-by-line so fenced code blocks are never split as images.
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const inlineOrRefPattern = /!\[([^\]]*)\](?:\(([^)\n]+)\)|\[([^\]]*)\])/g
  let inFence = false
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? ''
    const suffix = lineIdx < lines.length - 1 ? '\n' : ''
    if (line.trim().startsWith('```')) {
      inFence = !inFence
      pushMarkdown(`${line}${suffix}`)
      continue
    }
    if (inFence) {
      pushMarkdown(`${line}${suffix}`)
      continue
    }
    let lastIndex = 0
    inlineOrRefPattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = inlineOrRefPattern.exec(line)) !== null) {
      const alt = match[1] ?? ''
      const inlineRaw = match[2]
      const refRaw = match[3]
      let src = ''
      if (inlineRaw !== undefined) {
        src = extractMarkdownImageDestination(inlineRaw)
      } else if (refRaw !== undefined) {
        const refKey = (refRaw.trim().length > 0 ? refRaw : alt).trim().toLowerCase()
        src = remoteDefs.get(refKey) ?? ''
      }
      if (isImmediateInlineImage(src)) {
        if (match.index > lastIndex) pushMarkdown(line.slice(lastIndex, match.index))
        segments.push({ kind: 'image', alt, src: src.trim() })
        lastIndex = match.index + match[0].length
      } else if (isRemoteHttpImage(src)) {
        if (match.index > lastIndex) pushMarkdown(line.slice(lastIndex, match.index))
        segments.push({ kind: 'remote-image', alt, src: src.trim() })
        lastIndex = match.index + match[0].length
      }
    }
    pushMarkdown(`${line.slice(lastIndex)}${suffix}`)
  }
  return segments
}

/** Inputs of {@link CourseMultiView}. */
export interface CourseMultiViewProps extends PropsLocale<typeof NS> {
  readonly viewMode: Exclude<CourseStageViewMode, 'theater'>
  readonly courseState: CourseState
  readonly extraFlashcards?: readonly CourseStudyCard[] | undefined
  readonly activeBeatIndex: number
  readonly isPlaying: boolean
  readonly playbackRate: number
  readonly onSelectBeat: (index: number) => void
  readonly onTogglePlay: () => void
  readonly onAskAnchor: (anchor: QaAnchor, label: string) => void
  readonly onWidgetAction?: ((event: WidgetActionEvent) => void | Promise<void>) | undefined
  readonly onExport?: ((format: CourseExportFormat) => void | Promise<void>) | undefined
  /** Whether Host LuaLaTeX PDF export is available for the current stage view. */
  readonly canExportPdf?: boolean | undefined
}

function speakerLocaleKey(speaker: BeatSpeaker | undefined): CourseLocaleKey {
  switch (speaker) {
    case 'cohost': return 'view.speakerCohost'
    case 'character_a': return 'view.speakerCharA'
    case 'character_b': return 'view.speakerCharB'
    case 'host':
    default:
      return 'view.speakerHost'
  }
}

function speakerTone(speaker: BeatSpeaker | undefined): 'info' | 'success' | 'neutral' {
  if (speaker === 'cohost' || speaker === 'character_b') return 'success'
  if (speaker === 'character_a') return 'info'
  return 'neutral'
}

function NotesRemoteImagePlaceholder({
  remoteKey,
  alt,
  src,
  notice,
  loadLabel,
  onLoad,
}: {
  readonly remoteKey: string
  readonly alt: string
  readonly src: string
  readonly notice: string
  readonly loadLabel: string
  readonly onLoad: (key: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onLoad(remoteKey)
  }, [onLoad, remoteKey])
  return (
    <div
      className={css.remoteImageCard}
      data-testid="course-notes-remote-image-placeholder"
      data-remote-src={src}
    >
      <div className={css.remoteImageMeta}>
        <span className={css.remoteImageNotice}>{notice}</span>
        {alt.length > 0 && <span className={css.remoteImageAlt}>{alt}</span>}
        <code className={css.remoteImageUrl}>{src}</code>
      </div>
      <Button
        variant="outline"
        size="sm"
        data-testid="course-notes-load-remote-image"
        onClick={handleClick}
      >
        {loadLabel}
      </Button>
    </div>
  )
}

function AudioBeatRow({
  index,
  beatId,
  spokenScript,
  speaker,
  active,
  onSelect,
  t,
}: {
  readonly index: number
  readonly beatId: string
  readonly spokenScript: string
  readonly speaker?: BeatSpeaker | undefined
  readonly active: boolean
  readonly onSelect: (idx: number) => void
  readonly t: PropsLocale<typeof NS>['t']
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(index)
  }, [index, onSelect])
  return (
    <button
      type="button"
      className={clsx(css.beatItem, active && css.beatItemActive)}
      data-testid={`course-audio-beat-${index + 1}`}
      data-beat-id={beatId}
      data-active={active ? 'true' : 'false'}
      onClick={handleClick}
    >
      <span className={css.beatIndex}>{index + 1}</span>
      <div className={css.beatContent}>
        <div className={css.beatSpeakerRow}>
          <Tag tone={speakerTone(speaker)}>{t(speakerLocaleKey(speaker))}</Tag>
        </div>
        <span className={css.beatText}>{spokenScript}</span>
      </div>
    </button>
  )
}

/**
 * Render the selected non-theater projection (`notes`, `mindmap`, `audio`, or `flashcards`)
 * directly over the live or mock {@link CourseState}.
 * @param props - view mode, course state, playback controls, export callback, and translator.
 * @returns projected multi-view panel.
 */
export function CourseMultiView({
  viewMode,
  courseState,
  extraFlashcards,
  activeBeatIndex,
  isPlaying,
  playbackRate,
  onSelectBeat,
  onTogglePlay,
  onAskAnchor,
  onWidgetAction,
  onExport,
  canExportPdf,
  t,
}: CourseMultiViewProps): ReactNode {
  const [copiedNotes, setCopiedNotes] = useState(false)
  const [lightboxImage, setLightboxImage] = useState<{ readonly src: string; readonly alt: string } | null>(null)
  const [loadedRemoteImages, setLoadedRemoteImages] = useState<ReadonlySet<string>>(() => new Set())
  const activeLanguage = t('settings.sampleLanguage')
  const { lightboxLabels } = useStageMarkdownAndLightboxLabels(t)

  const markdownNotes = useMemo(
    () => (viewMode === 'notes' ? exportCourseMarkdown(courseState, activeLanguage) : ''),
    [viewMode, courseState, activeLanguage],
  )
  const noteSegments = useMemo(
    () => (viewMode === 'notes' ? splitNotesMarkdownImages(markdownNotes) : []),
    [viewMode, markdownNotes],
  )

  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: {
      copyLabel: t('code.copyCode'),
      copiedLabel: t('math.copied'),
    },
    footnotes: t('stage.markdownFootnotes'),
  }), [t])

  const mindmapModule = useMemo<WidgetStageModule>(() => ({
    kind: 'widget',
    moduleId: 'course-view-mindmap',
    beatId: courseState.beats.at(-1)?.beatId ?? 'view',
    title: courseState.outline?.title ?? courseState.planningTopic ?? t('view.mindmap'),
    widgetType: 'mindmap',
    spec: synthesizeCourseMindmapSpec(courseState, activeLanguage),
    revision: courseState.beats.length + 1,
  }), [courseState, activeLanguage, t])

  const flashcardsModule = useMemo<WidgetStageModule>(() => ({
    kind: 'widget',
    moduleId: 'course-view-flashcards',
    beatId: courseState.beats.at(-1)?.beatId ?? 'view',
    title: t('view.flashcards'),
    widgetType: 'practice_cards',
    spec: buildCourseFlashcardsWidgetSpec(courseState, extraFlashcards),
    revision: courseState.beats.length + 1 + (extraFlashcards?.length ?? 0),
  }), [courseState, extraFlashcards, t])

  const handleCloseLightbox = useCallback(() => {
    setLightboxImage(null)
  }, [])

  const handleLoadRemoteImage = useCallback((remoteKey: string) => {
    setLoadedRemoteImages((prev) => {
      if (prev.has(remoteKey)) return prev
      const next = new Set(prev)
      next.add(remoteKey)
      return next
    })
  }, [])

  const handleCopyMarkdown = useCallback(() => {
    if (typeof globalThis.navigator === 'undefined') return
    const nav: { readonly clipboard?: Partial<Clipboard> } = globalThis.navigator
    const clip = nav.clipboard
    if (clip === undefined || typeof clip.writeText !== 'function') return
    void clip.writeText(markdownNotes).then(() => {
      setCopiedNotes(true)
      setTimeout(() => { setCopiedNotes(false) }, 1600)
    }).catch((_clipboardErr: unknown) => {
      // Clipboard write may be denied in unfocused or restricted contexts; ignore silently.
    })
  }, [markdownNotes])

  const handleExportMd = useCallback(() => {
    void onExport?.('markdown')
  }, [onExport])

  const handleExportHtml = useCallback(() => {
    void onExport?.('offline_html')
  }, [onExport])

  const handleExportLatexTex = useCallback(() => {
    void onExport?.('latex_tex')
  }, [onExport])

  const handleExportLatexPdf = useCallback(() => {
    void onExport?.('latex_pdf')
  }, [onExport])

  const handleExportAnki = useCallback(() => {
    void onExport?.('anki_csv')
  }, [onExport])

  if (viewMode === 'notes') {
    return (
      <section className={css.root} data-testid="course-multiview-notes">
        <header className={css.toolbar}>
          <span className={css.toolbarTitle}>
            <IconDeliverDocRegular size={14} />
            <span>{t('view.notesTitle')}</span>
          </span>
          <div className={css.toolbarActions}>
            <Button variant="ghost" size="sm" data-testid="course-notes-copy" onClick={handleCopyMarkdown}>
              {copiedNotes ? <IconCheckOutlineRegular size={13} /> : <IconCopyOutlineRegular size={13} />}
              <span>{copiedNotes ? t('math.copied') : t('view.copyMarkdown')}</span>
            </Button>
            {onExport !== undefined && (
              <>
                <Button variant="outline" size="sm" data-testid="course-export-md" onClick={handleExportMd}>
                  <IconDownloadOutlineRegular size={13} />
                  <span>{t('export.markdown')}</span>
                </Button>
                <Button variant="outline" size="sm" data-testid="course-export-html" onClick={handleExportHtml}>
                  <IconDownloadOutlineRegular size={13} />
                  <span>{t('export.offlineHtml')}</span>
                </Button>
                <Button variant="outline" size="sm" data-testid="course-export-latex-tex" onClick={handleExportLatexTex}>
                  <IconDownloadOutlineRegular size={13} />
                  <span>{t('export.latexTex')}</span>
                </Button>
                {canExportPdf !== false && (
                  <Button variant="outline" size="sm" data-testid="course-export-latex-pdf" onClick={handleExportLatexPdf}>
                    <IconDownloadOutlineRegular size={13} />
                    <span>{t('export.latexPdf')}</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </header>
        <div className={css.notesBody}>
          {noteSegments.map((seg, idx) => {
            if (seg.kind === 'image') {
              return (
                <figure key={`img-${idx}`} className={css.noteFigure}>
                  <button
                    type="button"
                    className={css.noteImageBtn}
                    aria-label={seg.alt || t('canvas.zoomImage')}
                    onClick={() => { setLightboxImage({ src: seg.src, alt: seg.alt }) }}
                  >
                    <img className={css.noteImage} src={seg.src} alt={seg.alt} />
                  </button>
                  {seg.alt.length > 0 && <figcaption className={css.noteCaption}>{seg.alt}</figcaption>}
                </figure>
              )
            }
            if (seg.kind === 'remote-image') {
              const remoteKey = `${idx}:${seg.src}`
              if (loadedRemoteImages.has(remoteKey)) {
                return (
                  <figure key={`remote-img-${idx}`} className={css.noteFigure}>
                    <button
                      type="button"
                      className={css.noteImageBtn}
                      aria-label={seg.alt || t('canvas.zoomImage')}
                      onClick={() => { setLightboxImage({ src: seg.src, alt: seg.alt }) }}
                    >
                      <img className={css.noteImage} src={seg.src} alt={seg.alt} />
                    </button>
                    {seg.alt.length > 0 && <figcaption className={css.noteCaption}>{seg.alt}</figcaption>}
                  </figure>
                )
              }
              return (
                <NotesRemoteImagePlaceholder
                  key={`remote-ph-${idx}`}
                  remoteKey={remoteKey}
                  alt={seg.alt}
                  src={seg.src}
                  notice={t('view.remoteImageNotice')}
                  loadLabel={t('view.loadRemoteImage')}
                  onLoad={handleLoadRemoteImage}
                />
              )
            }
            return <MarkdownText key={`md-${idx}`} text={seg.text} labels={markdownLabels} />
          })}
        </div>
        {lightboxImage !== null && (
          <ImageLightbox
            src={lightboxImage.src}
            alt={lightboxImage.alt}
            labels={lightboxLabels}
            onClose={handleCloseLightbox}
          />
        )}
      </section>
    )
  }

  if (viewMode === 'mindmap') {
    return (
      <section className={css.root} data-testid="course-multiview-mindmap">
        <div className={css.widgetWrap}>
          <WidgetRegistry
            module={mindmapModule}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            t={t}
          />
        </div>
      </section>
    )
  }

  if (viewMode === 'flashcards') {
    return (
      <section className={css.root} data-testid="course-multiview-flashcards">
        <header className={css.toolbar}>
          <span className={css.toolbarTitle}>
            <IconLayersOutlineRegular size={14} />
            <span>{t('view.flashcardsTitle')}</span>
          </span>
          {onExport !== undefined && (
            <Button variant="outline" size="sm" data-testid="course-export-anki" onClick={handleExportAnki}>
              <IconDownloadOutlineRegular size={13} />
              <span>{t('export.ankiCsv')}</span>
            </Button>
          )}
        </header>
        <div className={css.widgetWrap}>
          <WidgetRegistry
            module={flashcardsModule}
            onAskAnchor={onAskAnchor}
            onWidgetAction={onWidgetAction}
            isCompleted={courseState.phase === 'COMPLETED'}
            t={t}
          />
        </div>
      </section>
    )
  }

  // viewMode === 'audio' (Dual-Voice Podcast / Commute Audio Player)
  return (
    <section className={css.root} data-testid="course-multiview-audio">
      <header className={css.toolbar}>
        <span className={css.toolbarTitle}>
          <IconSpeakerOutlineRegular size={14} />
          <span>{t('view.audioTitle')}</span>
        </span>
        <div className={css.toolbarActions}>
          <Tag tone="info">{t('stage.speedBadge', { rate: String(playbackRate) })}</Tag>
          <Button
            variant="primary"
            size="sm"
            data-testid="course-audio-play-toggle"
            disabled={courseState.beats.length === 0}
            onClick={onTogglePlay}
          >
            {isPlaying ? <IconPauseOutlineRegular size={13} /> : <IconPlayOutlineRegular size={13} />}
            <span>{isPlaying ? t('stage.pause') : t('stage.play')}</span>
          </Button>
        </div>
      </header>
      <div className={css.audioBody}>
        <div className={css.audioSummaryCard}>
          <div className={css.audioMeta}>
            <h4 className={css.audioHeading}>
              {courseState.outline?.title ?? courseState.planningTopic ?? t('tab.title')}
            </h4>
            <span className={css.audioSub}>
              {t('view.audioSubtitle', { count: String(courseState.beats.length) })}
            </span>
          </div>
          <Tag tone="quiet">{t('view.audioDualBadge')}</Tag>
        </div>
        {courseState.beats.length === 0 ? (
          <div className={css.emptyState}>{t('view.audioEmpty')}</div>
        ) : (
          <div className={css.beatList} role="list">
            {courseState.beats.map((beat, idx) => (
              <AudioBeatRow
                key={`${beat.beatId}-${beat.beatSeq}`}
                index={idx}
                beatId={beat.beatId}
                spokenScript={beat.spokenScript}
                speaker={beat.speaker}
                active={idx === activeBeatIndex}
                onSelect={onSelectBeat}
                t={t}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
