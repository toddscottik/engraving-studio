/* global window, document, fetch */
;(function () {
  'use strict'

  var frame = document.getElementById('engraving-embed')
  var placeholder = document.getElementById('engraving-placeholder')
  if (frame) {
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
  }

  var orderPanel = document.querySelector('[data-order-panel]')
  var confirmButton = document.getElementById('confirm-order-button')
  var orderError = document.querySelector('[data-order-error]')
  var orderStatus = document.querySelector('[data-order-status]')
  var orderSummary = document.querySelector('[data-order-confirmation]')
  if (!orderPanel || !confirmButton || !orderError || !orderStatus || !orderSummary) return

  function showOrderError(message) {
    orderStatus.hidden = true
    orderStatus.textContent = ''
    orderError.textContent = message
    orderError.hidden = false
  }

  function showOrderStatus(message) {
    orderError.hidden = true
    orderError.textContent = ''
    orderStatus.textContent = message
    orderStatus.hidden = false
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function isConfirmationLine(line) {
    return (
      !!line &&
      typeof line === 'object' &&
      typeof line.orderLineId === 'string' &&
      typeof line.submissionId === 'string' &&
      typeof line.variantId === 'string' &&
      typeof line.sessionId === 'string' &&
      typeof line.revisionId === 'string'
    )
  }

  function isConfirmationResponse(data) {
    return (
      !!data &&
      typeof data === 'object' &&
      data.ok === true &&
      (data.status === 200 || data.status === 201) &&
      typeof data.orderId === 'string' &&
      typeof data.confirmedBy === 'string' &&
      typeof data.confirmedAt === 'string' &&
      Array.isArray(data.lines) &&
      data.lines.length > 0 &&
      data.lines.every(isConfirmationLine)
    )
  }

  function orderErrorMessage(data) {
    var code = data && typeof data === 'object' && typeof data.error === 'string' ? data.error : ''
    switch (code) {
      case 'order_line_conflict':
        return (
          'A cart line changed after this order was confirmed' +
          (typeof data.orderLineId === 'string' && data.orderLineId ? ' (' + data.orderLineId + ')' : '') +
          '. Restore the confirmed line to replay the order.'
        )
      case 'order_conflict':
        return 'The cart lines changed after this order was confirmed. Restore the confirmed lines to replay the order.'
      case 'variant_mismatch':
      case 'session_mismatch':
      case 'revision_mismatch':
        return 'A cart line no longer matches its stored submission. Restore the cart line and try again.'
      case 'submission_not_found':
        return 'A cart line submission could not be found by the service.'
      case 'empty_cart':
        return 'The cart is empty. Add a personalized design first.'
      case 'merchant_not_configured':
        return 'Order confirmation is not configured on the server.'
      case 'service_unavailable':
        return 'The order service is unavailable. Try again later.'
      default:
        return 'Order confirmation failed. Try again later.'
    }
  }

  function parseOrderJson(text) {
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  }

  function renderConfirmation(data) {
    while (orderSummary.firstChild) orderSummary.removeChild(orderSummary.firstChild)
    orderSummary.appendChild(el('h3', 'order-confirmation-title', 'Confirmed order'))

    var meta = el('p', 'order-meta')
    meta.appendChild(document.createTextNode('Order '))
    meta.appendChild(el('code', null, data.orderId))
    meta.appendChild(document.createElement('br'))
    meta.appendChild(document.createTextNode('Confirmed by '))
    meta.appendChild(el('strong', null, data.confirmedBy))
    meta.appendChild(document.createTextNode(' at '))
    var time = el('time', null, data.confirmedAt)
    time.setAttribute('datetime', data.confirmedAt)
    meta.appendChild(time)
    orderSummary.appendChild(meta)

    var list = el('ul', 'order-lines')
    data.lines.forEach(function (line) {
      var item = el('li', 'order-line')
      item.setAttribute('data-order-line', line.orderLineId)
      var title = el('p', 'order-line-title')
      title.appendChild(document.createTextNode('Line '))
      title.appendChild(el('code', null, line.orderLineId))
      item.appendChild(title)
      var refs = el('p', 'order-line-refs')
      refs.appendChild(document.createTextNode('Submission '))
      refs.appendChild(el('code', null, line.submissionId))
      refs.appendChild(document.createElement('br'))
      refs.appendChild(document.createTextNode('Variant '))
      refs.appendChild(el('code', null, line.variantId))
      refs.appendChild(document.createTextNode(' · Session '))
      refs.appendChild(el('code', null, line.sessionId))
      refs.appendChild(document.createElement('br'))
      refs.appendChild(document.createTextNode('Revision '))
      refs.appendChild(el('code', null, line.revisionId))
      item.appendChild(refs)
      list.appendChild(item)
    })
    orderSummary.appendChild(list)
    orderSummary.hidden = false
  }

  confirmButton.addEventListener('click', function () {
    if (confirmButton.disabled) return
    confirmButton.disabled = true
    orderPanel.setAttribute('aria-busy', 'true')
    showOrderStatus('Confirming order…')
    fetch('/order.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
      .then(function (response) {
        return response.text().then(function (text) {
          return { status: response.status, data: parseOrderJson(text) }
        })
      })
      .then(function (result) {
        if (result.status === 200 && isConfirmationResponse(result.data)) {
          renderConfirmation(result.data)
          showOrderStatus(
            result.data.status === 201
              ? 'Order confirmed.'
              : 'Order confirmation replayed (already confirmed).',
          )
          return
        }
        showOrderError(orderErrorMessage(result.data))
      })
      .catch(function () {
        showOrderError('The order request failed. Check your connection and try again.')
      })
      .then(function () {
        orderPanel.removeAttribute('aria-busy')
        confirmButton.disabled = false
      })
  })
})()
