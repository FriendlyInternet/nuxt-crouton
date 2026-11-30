/**
 * Image + Text Block TipTap Extension (#4599)
 *
 * A photo beside free-form content. Unlike the other page blocks this node is
 * NOT an atom: it holds child blocks (`content: 'block+'`), edited in place via
 * NodeViewContent, so the text keeps every formatting/block option of the page.
 *
 * Not an extension of twoColumnBlock: that block's columns are plain text
 * fields and can't hold formatted child content.
 */

import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import type { MediaTextBlockAttrs } from '../../types/blocks'
import { mediaTextBlockDefinition } from '../../utils/block-registry'
import { generateBlockId, blockIdAttribute, booleanAttr } from './block-utils'
import MediaTextBlockView from '../../components/Blocks/Views/MediaTextBlockView.vue'

interface MediaTextBlockOptions {
  HTMLAttributes: Record<string, unknown>
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    mediaTextBlock: {
      /**
       * Insert an Image + text block (with one empty paragraph to type in)
       */
      insertMediaTextBlock: (attrs?: Partial<MediaTextBlockAttrs>) => ReturnType
      /**
       * Update Image + text block attributes
       */
      updateMediaTextBlock: (attrs: Partial<MediaTextBlockAttrs>) => ReturnType
    }
  }
}

export const MediaTextBlock = Node.create<MediaTextBlockOptions>({
  name: 'mediaTextBlock',

  group: 'block',

  content: 'block+',

  draggable: true,

  defining: true,

  addOptions() {
    return {
      HTMLAttributes: {}
    }
  },

  addAttributes() {
    return {
      ...blockIdAttribute,
      src: {
        default: mediaTextBlockDefinition.defaultAttrs.src,
        parseHTML: (element: Element) => element.getAttribute('data-src') || '',
        renderHTML: (attributes: { src?: string }) => ({ 'data-src': attributes.src || '' })
      },
      alt: {
        default: mediaTextBlockDefinition.defaultAttrs.alt,
        parseHTML: (element: Element) => element.getAttribute('data-alt') || '',
        renderHTML: (attributes: { alt?: string }) => ({ 'data-alt': attributes.alt || '' })
      },
      side: {
        default: mediaTextBlockDefinition.defaultAttrs.side,
        parseHTML: (element: Element) => (element.getAttribute('data-side') === 'right' ? 'right' : 'left'),
        renderHTML: (attributes: { side?: string }) => ({ 'data-side': attributes.side === 'right' ? 'right' : 'left' })
      },
      sticky: booleanAttr('sticky', true),
      frame: booleanAttr('frame', true)
    }
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="media-text-block"]'
      }
    ]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(
      this.options.HTMLAttributes,
      HTMLAttributes,
      { 'data-type': 'media-text-block' }
    ), 0]
  },

  addCommands() {
    return {
      insertMediaTextBlock: (attrs?: Partial<MediaTextBlockAttrs>) => ({ commands }) => {
        return commands.insertContent({
          type: this.name,
          attrs: {
            blockId: generateBlockId(),
            ...mediaTextBlockDefinition.defaultAttrs,
            ...attrs
          },
          content: [{ type: 'paragraph' }]
        })
      },
      updateMediaTextBlock: (attrs: Partial<MediaTextBlockAttrs>) => ({ commands }) => {
        return commands.updateAttributes(this.name, attrs)
      }
    }
  },

  addNodeView() {
    return VueNodeViewRenderer(MediaTextBlockView as any)
  }
})
