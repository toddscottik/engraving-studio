/* global window, document */
;(function () {
  'use strict'

  var frame = document.getElementById('engraving-embed')
  var placeholder = document.getElementById('engraving-placeholder')
  if (!frame) return

  window.addEventListener('message', function (event) {
    // Only accept messages from this storefront's own origin and this iframe.
    if (event.origin !== window.location.origin) return
    if (event.source !== frame.contentWindow) return
    var data = event.data
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return

    if (data.type === 'engraving:submitted') {
      // The server-side cart now contains the verified line. Reload so the
      // storefront renders the authoritative PHP session cart.
      window.location.reload()
      return
    }

    if (data.type === 'engraving:exit') {
      frame.hidden = true
      if (placeholder) {
        placeholder.hidden = false
        placeholder.setAttribute('role', 'status')
      }
    }
  })
})()
