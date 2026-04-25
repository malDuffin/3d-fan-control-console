import React from 'react';

interface Props {
  lastPacket: {
    commandId?: number;
    payloadText?: string;
    payloadHex?: string;
    packetHex?: string;
    parsed?: Record<string, unknown>;
  } | null;
}

export function ResponseInspector({ lastPacket }: Props) {
  if (!lastPacket) {
    return (
      <div className="panel">
        <div className="panel-header">Response Inspector</div>
        <div className="panel-body text-muted">
          No packet selected. Send a command or click a log entry to inspect it.
        </div>
      </div>
    );
  }

  const { commandId, payloadText, payloadHex, packetHex, parsed } = lastPacket;

  return (
    <div className="panel">
      <div className="panel-header">
        Response Inspector
        {commandId != null && <span style={{ fontWeight: 400, fontSize: 11 }}>
          — Command 0x{commandId.toString(16).padStart(2, '0')} (decimal {commandId})
        </span>}
      </div>
      <div className="panel-body">
        {/* Packet framing breakdown */}
        <div className="inspector-section">
          <h4>Full Packet (hex)</h4>
          <div className="hex-dump">{packetHex || '(empty)'}</div>
        </div>

        <div className="inspector-section">
          <h4>Payload (hex)</h4>
          <div className="hex-dump">{payloadHex || '(empty)'}</div>
        </div>

        <div className="inspector-section">
          <h4>Payload (UTF-8)</h4>
          <div className="hex-dump">{payloadText || '(empty)'}</div>
        </div>

        {/* Framing breakdown */}
        {packetHex && (
          <div className="inspector-section">
            <h4>Framing Breakdown</h4>
            <div className="hex-dump">
              {(() => {
                const bytes = packetHex.split(' ');
                const lines = [];
                if (bytes.length >= 1) lines.push(`Head:      ${bytes[0]}`);
                if (bytes.length >= 5) lines.push(`Length:    ${bytes.slice(1, 5).join(' ')}`);
                if (bytes.length >= 6) lines.push(`Command:   ${bytes[5]}`);
                if (bytes.length > 7) lines.push(`Payload:   ${bytes.slice(6, -1).join(' ')}`);
                if (bytes.length >= 2) lines.push(`Tail:      ${bytes[bytes.length - 1]}`);
                return lines.join('\n');
              })()}
            </div>
          </div>
        )}

        {/* Parsed data */}
        {parsed && (
          <div className="inspector-section">
            <h4>Parsed Interpretation</h4>
            <div className="hex-dump">{JSON.stringify(parsed, null, 2)}</div>
          </div>
        )}

        {/* Candidate structures for 0x02 */}
        {parsed && (parsed as any)._strategies && (
          <div className="inspector-section">
            <h4>Parsing Strategies (for reverse-engineering)</h4>
            <div className="hex-dump">{JSON.stringify((parsed as any)._strategies, null, 2)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
