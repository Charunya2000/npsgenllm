import React from 'react';

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'sans-serif', background: '#f8f9fa' }}>
        {children}
      </body>
    </html>
  );
}
