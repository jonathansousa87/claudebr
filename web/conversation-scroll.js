export function createConversationScroll({ container, newContentButton, threshold = 24 }) {
  let following = true

  function distanceFromBottom() {
    return Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop)
  }

  function syncFromPosition() {
    following = distanceFromBottom() <= threshold
    newContentButton.hidden = following
  }

  function pauseFollowing() {
    following = false
    newContentButton.hidden = false
  }

  function scrollToBottom(force = false) {
    if (!force && !following) {
      newContentButton.hidden = false
      return
    }
    following = true
    container.scrollTop = container.scrollHeight
    newContentButton.hidden = true
  }

  container.addEventListener('scroll', syncFromPosition, { passive: true })
  container.addEventListener('wheel', event => {
    if (event.deltaY < 0) pauseFollowing()
  }, { passive: true })
  container.addEventListener('touchstart', pauseFollowing, { passive: true })
  container.addEventListener('keydown', event => {
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pauseFollowing()
  })
  newContentButton.addEventListener('click', () => scrollToBottom(true))

  return {
    isFollowing: () => following,
    scrollToBottom,
  }
}
