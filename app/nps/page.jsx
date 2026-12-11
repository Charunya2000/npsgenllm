"use client";
import React, { useState } from 'react';
import { submitNps } from '../clientServices/npsService';
import ReactMarkdown from 'react-markdown';

export default function Page() {
  const [nuid, setNuid] = useState("");
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    const response = await submitNps({ nuid, text });
    setResult(response);
    setLoading(false);
  };

  return (
    <main style={{ padding: '2rem', maxWidth: 500, margin: 'auto' }}>
      <h1>NPS Submission</h1>
      <form onSubmit={handleSubmit}>
        <input
          type="text"
          value={nuid}
          onChange={e => setNuid(e.target.value)}
          style={{ width: '100%', marginBottom: '1rem', padding: '0.5rem', fontSize: '1rem' }}
          placeholder="Enter NUID..."
          required
        />
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          rows={6}
          style={{ width: '100%', marginBottom: '1rem' }}
          placeholder="Enter your text here..."
          required
        />
        <button type="submit" disabled={loading} style={{ padding: '0.5rem 1rem' }}>
          {loading ? 'Submitting...' : 'Submit'}
        </button>
      </form>
      {result && (
        <div style={{ marginTop: '1rem' }}>
          <strong>Response:</strong>
          <pre>{JSON.stringify(result, null, 2)}</pre>
          {result.data && typeof result.data === 'string' && (
            <div style={{ marginTop: '1rem', background: '#f4f4f4', padding: '1rem', borderRadius: '6px' }}>
              <ReactMarkdown>{result.data}</ReactMarkdown>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
