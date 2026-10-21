// Verify readable assistant Markdown and defensive handling of model content.
import React from 'react';
import {it,expect} from 'vitest';
import {render,screen} from '@testing-library/react';
import {AgentText} from '../../src/AgentText';

it('renders headings, emphasis and lists from literal escaped newlines',()=>{
 const {container}=render(<AgentText text={'## Your plan\\n\\nEnjoy **Paris**.\\n\\n1. Visit a museum\\n2. Walk by the river'}/>);
 expect(screen.getByRole('heading',{name:'Your plan'})).toBeInTheDocument();
 expect(container.querySelector('strong')).toHaveTextContent('Paris');
 expect(screen.getAllByRole('listitem')).toHaveLength(2);
 expect(container.textContent).not.toContain('\\n');
});

it('preserves actual paragraphs and literal escapes inside code',()=>{
 const {container}=render(<AgentText text={'First paragraph.\n\nSecond paragraph.\n\n`print("\\n")`'}/>);
 expect(container.querySelectorAll('p')).toHaveLength(3);
 expect(container.querySelector('code')).toHaveTextContent('print("\\n")');
});

it('does not render raw HTML, unsafe links, or remote images',()=>{
 const {container}=render(<AgentText text={'<script>alert(1)</script>\n\n[bad](javascript:alert)\n\n![Map](https://example.com/map.png)'}/>);
 expect(container.querySelector('script')).toBeNull();
 expect(container.querySelector('a')).not.toHaveAttribute('href');
 expect(container.querySelector('img')).toBeNull();
 expect(screen.getByText('Map')).toBeInTheDocument();
});

it('renders model-generated budget tables with headers and rows',()=>{
 render(<AgentText text={'| Item | Cost |\n| --- | --- |\n| Hotel | $600 |'}/>);
 expect(screen.getByRole('table')).toBeInTheDocument();
 expect(screen.getAllByRole('columnheader')).toHaveLength(2);
 expect(screen.getByRole('cell',{name:'$600'})).toBeInTheDocument();
});
