window.RadianceSortable = (() => {
    let _instances = [];
    let _dotnet = null;

    function destroy() {
        _instances.forEach(s => s.destroy());
        _instances = [];
    }

    function init(columnCount, dotnetRef) {
        destroy();
        _dotnet = dotnetRef;

        for (let i = 0; i < columnCount; i++) {
            const el = document.getElementById(`rack-col-${i}`);
            if (!el) continue;

            const s = Sortable.create(el, {
                group: { name: 'rack', pull: true, put: true },
                handle: '.module-drag-handle',
                animation: 120,
                ghostClass: 'rack-slot--ghost',
                chosenClass: 'rack-slot--chosen',
                dragClass: 'rack-slot--drag',

                // CRITICAL: prevent SortableJS from mutating the DOM.
                // Blazor owns the DOM — we just want the drag gesture + indices.
                onEnd(evt) {
                    document.body.classList.remove('is-dragging');

                    const moduleId = evt.item.dataset.moduleId;
                    const fromCol = parseInt(evt.from.dataset.col ?? '0');
                    const toCol = parseInt(evt.to.dataset.col ?? '0');
                    const fromIndex = evt.oldIndex ?? 0;
                    const toIndex = evt.newIndex ?? 0;

                    // Revert the DOM move SortableJS already made —
                    // put the element back where it was so Blazor's
                    // next render sees a clean starting state.
                    const fromEl = document.getElementById(`rack-col-${fromCol}`);
                    const toEl = document.getElementById(`rack-col-${toCol}`);

                    if (fromEl && toEl) {
                        // Remove from where SortableJS placed it
                        if (evt.item.parentNode === toEl) {
                            toEl.removeChild(evt.item);
                        }
                        // Re-insert at original position
                        const refNode = fromEl.children[fromIndex] ?? null;
                        fromEl.insertBefore(evt.item, refNode);
                    }

                    // Skip no-op
                    if (fromCol === toCol && fromIndex === toIndex) return;

                    if (_dotnet) {
                        _dotnet.invokeMethodAsync(
                            'OnModuleMoved',
                            moduleId, fromCol, fromIndex, toCol, toIndex
                        );
                    }
                },

                onStart() {
                    document.body.classList.add('is-dragging');
                },
            });

            _instances.push(s);
        }
    }

    return { init, destroy };
})();