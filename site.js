const note = document.querySelector('.note')
note.hidden = false
note.addEventListener('click', () => {
  const changed = note.closest('.art').classList.toggle('revised')
  note.setAttribute('aria-pressed', String(changed))
  note.querySelector('.note-label span').textContent = changed ? 'Resolved · Undo' : 'Try a comment'
  note.querySelector('.note-label use').setAttribute('href', changed ? '#check' : '#bubble')
  note.querySelector('.note-text').textContent = changed
    ? 'The ticket button is now orange.'
    : 'Make the ticket button orange.'
  note.querySelector('.note-go use').setAttribute('href', changed ? '#undo' : '#arrow')
  document.querySelector('.window img').alt =
    'Orbit Festival website with a chrome sculpture and a ' +
    (changed ? 'bright orange' : 'white') +
    ' Get tickets button.'
  document.querySelector('.pin').textContent = changed ? '✓' : '1'
})

const player = document.querySelector('video')
const chapters = [...document.querySelectorAll('.chapters li a')]
const start = (link) => Number(link.hash.split('=')[1])
function playAt(time) {
  player.currentTime = time
  player.play().catch(() => player.focus({ preventScroll: true }))
}
document.querySelector('#watch').addEventListener('click', (event) => {
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey) playAt(0)
})
chapters.forEach((link) =>
  link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    playAt(start(link))
    const bounds = player.getBoundingClientRect()
    if (bounds.top < 0 || bounds.bottom > innerHeight) player.scrollIntoView({ block: 'center' })
  }),
)
player.addEventListener('timeupdate', () => {
  const current = chapters.filter((link) => start(link) <= player.currentTime).pop()
  chapters.forEach((link) => {
    if (link === current) link.setAttribute('aria-current', 'time')
    else link.removeAttribute('aria-current')
  })
})

const descriptions = {
  start: 'New design dialog with a brief and a screenshot attached.',
  review: 'Review thread alongside four Quiet Leaf artboards.',
  checks: 'Checks listing low contrast, missing alt text, clipped text and horizontal overflow.',
  rounds: 'Read-only view before round one, with a restore button and changed artboards marked.',
  build: 'Build request preview showing the selected artboard, tweak values and review notes.',
}
const example = document.querySelector('.example a')
const steps = document.querySelectorAll('.steps details')
steps.forEach((step) =>
  step.addEventListener('toggle', () => {
    if (!step.open) return
    steps.forEach((other) => {
      if (other !== step) other.open = false
    })
    example.href = 'media/' + step.dataset.shot + '.webp'
    const img = example.querySelector('img')
    img.alt = descriptions[step.dataset.shot]
    img.src = example.href
  }),
)

const copy = document.querySelector('#copy-command')
const command = document.querySelector('.command code')
const status = document.querySelector('.status')
let clearMessage
copy.hidden = false
copy.addEventListener('click', async () => {
  clearTimeout(clearMessage)
  try {
    await navigator.clipboard.writeText(command.textContent)
    status.textContent = 'Command copied.'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(command)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    status.textContent = 'Command selected. Copy it with your browser’s Copy command.'
  }
  clearMessage = setTimeout(() => {
    status.textContent = ''
  }, 4000)
})
