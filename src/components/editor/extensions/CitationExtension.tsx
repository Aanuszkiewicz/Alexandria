import { createContext, useContext } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewProps } from '@tiptap/react';
import { CitationChip } from '../../common/CitationHoverCard';
import { CitationEvidence } from '../../../types';

export interface CitationExtensionOptions {
  evidenceRegistry: Record<number, CitationEvidence>;
  onCitationClick?: (evidence: CitationEvidence) => void;
  onPinArticle?: (title: string) => void;
}

/** Live registry for node views (extension options are captured once at editor creation). */
export const CitationContext = createContext<CitationExtensionOptions>({ evidenceRegistry: {} });

const CitationBadgeView = ({ node }: NodeViewProps) => {
  const index = (node.attrs.index as number) || 1;
  const { evidenceRegistry, onCitationClick, onPinArticle } = useContext(CitationContext);
  return (
    <NodeViewWrapper as="span" className="inline">
      <CitationChip index={index} evidence={evidenceRegistry[index]} onOpen={onCitationClick} onPinArticle={onPinArticle} />
    </NodeViewWrapper>
  );
};

export const CitationExtension = Node.create<CitationExtensionOptions>({
  name: 'citationBadge',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { evidenceRegistry: {}, onCitationClick: undefined, onPinArticle: undefined };
  },

  addAttributes() {
    return {
      index: {
        default: 1,
        parseHTML: (element) => parseInt(element.getAttribute('data-index') || '1', 10),
        renderHTML: (attributes) => ({ 'data-type': 'citation-badge', 'data-index': attributes.index }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="citation-badge"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'citation-badge' }, HTMLAttributes), `[${HTMLAttributes['data-index'] || 1}]`];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CitationBadgeView);
  },
});
