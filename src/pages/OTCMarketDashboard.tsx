                  </div>
                  <div className="flex items-center gap-2">
                    <Zap className={`w-4 h-4 ${analysis.patterns.confluence.score >= 2 ? "text-yellow-400" : "text-slate-600"}`} />
                    <span className="text-slate-400">Confluence:</span>
                    <span className={analysis.patterns.confluence.score >= 2 ? "text-yellow-400 font-bold" : "text-slate-600"}>
                      {analysis.patterns.confluence.score >= 2 ? `${analysis.patterns.confluence.score}x — ${analysis.patterns.confluence.points.join(" + ")}` : `${analysis.patterns.confluence.score}x`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {analysis.patterns.trap.detected ? <AlertTriangle className="w-4 h-4 text-orange-400 animate-pulse" /> : <Shield className="w-4 h-4 text-slate-600" />}
                    <span className="text-slate-400">Trap Detection:</span>
                    <span className={analysis.patterns.trap.detected ? "text-orange-400 font-bold" : "text-slate-600"}>
                      {analysis.patterns.trap.detected ? `${analysis.patterns.trap.type} → ${analysis.patterns.trap.direction} (${analysis.patterns.trap.score}/100)` : "No confirmed trap"}
                    </span>
                  </div>
                  {analysis.patterns.trap.detected && (
                    <div className="ml-6 rounded bg-orange-950/30 border border-orange-800/50 p-2 text-orange-200">
                      <div className="font-bold mb-1">Trap confirmations</div>
                      {analysis.patterns.trap.confirmations.map((item, index) => <div key={index}>• {item}</div>)}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Activity className={`w-4 h-4 ${analysis.patterns.autoPrediction.prediction !== "WAIT" ? "text-fuchsia-400" : "text-slate-600"}`} />
                    <span className="text-slate-400">Auto Pattern:</span>
                    <span className={analysis.patterns.autoPrediction.prediction !== "WAIT" ? (analysis.patterns.autoPrediction.prediction === "CALL" ? "text-emerald-400 font-bold" : "text-red-400 font-bold") : "text-slate-600"}>
                      {analysis.patterns.autoPrediction.prediction !== "WAIT" ? `${analysis.patterns.autoPrediction.prediction} (${analysis.patterns.autoPrediction.matched} ${analysis.patterns.autoPrediction.confidence.toFixed(0)}%)` : "No match"}
                    </span>
                  </div>
                  {analysis.reversed && (
                    <div className="mt-2 px-2 py-1.5 bg-orange-900/40 border border-orange-500/50 rounded text-orange-400 font-bold text-center">
                      REVERSE LOGIC ACTIVATED — Signal Flipped
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* LIVE ANALYSIS */}
            {analysis && (
              <div className={card}>
                <h3 className="text-xs font-bold text-slate-400 uppercase mb-3 tracking-wider font-mono">Live Analysis</h3>
                <div className="text-xs text-slate-300 space-y-2 font-mono">
                  <div>Latest: #{latest?.id} {latest?.shape}</div>
                  <div>Price: {priceText(analysis.price)} {round ? "ROUND SNR" : ""}</div>
                  <div>Structure: {analysis.structure ?? "Awaiting pivot"}</div>
                  <div>Sequence: <span className="text-cyan-300 break-all">{analysis.sequence.join(" → ")}</span></div>
                  <div>Evidence: <span className="text-emerald-400">{analysis.confidence.toFixed(1)}%</span></div>
                  <div>RSI14: {analysis.indicators.rsi14 == null ? "—" : analysis.indicators.rsi14.toFixed(1)}</div>
                  <div className="text-slate-400">{analysis.reasons.join(" • ")}</div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN */}
          <div className="lg:col-span-2 space-y-4">
            <div className={card}>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-slate-400">OTC CHART + CANDLE VISION + ZIGZAG + AUTO S/R LINES</span>
                {active && <button onClick={() => setLocked((v) => !v)} className="px-3 py-1 rounded text-xs font-bold text-cyan-400 bg-cyan-900/60">{locked ? "ROI Locked" : "Drag / Resize ROI"}</button>}
              </div>
              <div ref={containerRef} className="bg-[#020617] rounded-lg aspect-video flex items-center justify-center overflow-hidden border border-slate-900 relative select-none">
                {active ? (
                  <>
                    <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain pointer-events-none" />
                    <canvas ref={overlayRef} className="absolute inset-0 pointer-events-none w-full h-full z-10" />
                    <div onMouseDown={mouseDown} style={{ left: roi.x, top: roi.y, width: roi.width, height: roi.height }} className={`absolute border-2 ${locked ? "border-amber-400" : "border-cyan-400 cursor-move"} p-1 z-20`}>
                      <div className="text-[10px] font-mono text-cyan-300 bg-slate-950/80 px-1">AI CANDLE TARGET</div>
                      {!locked && <div onMouseDown={resizeDown} className="w-3.5 h-3.5 bg-cyan-400 absolute bottom-0 right-0 cursor-se-resize" />}
                    </div>
                  </>
                ) : (
                  <div className="text-center">
                    <p className="text-slate-500">Connect OTC chart screen to start TRADER_YODHA_X_AI.</p>
                    <p className="text-xs text-slate-600 mt-2">The AI reads visible candles and price action, then looks for confirmed fake breakouts, liquidity sweeps and rejection patterns. It cannot see actual trader positions.</p>
                  </div>
                )}
              </div>
              <canvas ref={canvasRef} className="hidden" />
              <canvas ref={ocrCanvasRef} className="hidden" />
              <div className="mt-3 px-4 py-2 bg-[#020617] rounded-lg border-l-4 border-cyan-500 flex items-center gap-2">
                {scanning && <Loader2 className="w-4 h-4 animate-spin text-cyan-400 flex-shrink-0" />}
                <p className="text-xs text-slate-400"><strong className="text-cyan-400">Status:</strong> {status}</p>
              </div>
            </div>

            <div className={`${card} p-6`}>
              <div className="flex items-center justify-between mb-4">
                <span className="px-3 py-1 bg-amber-900/50 text-amber-300 text-xs font-bold rounded">TRADER YODHA X — OTC TRAP-FIRST SIGNAL ENGINE</span>
                <span className="text-xs text-slate-500 font-mono flex items-center gap-1"><Activity className="w-3 h-3" />2-Minute Deep Trap Scan</span>
              </div>
              <div className="text-center py-8">
                <div className={`inline-block px-14 py-6 rounded-2xl text-6xl font-black tracking-widest border-4 ${signal === "CALL" ? "bg-emerald-500/10 border-emerald-400 text-emerald-400" : signal === "PUT" ? "bg-red-500/10 border-red-400 text-red-400" : "bg-slate-800 border-slate-700 text-slate-600"}`}>
                  {signal}
                </div>
                {reversed && signal !== "WAIT" && <div className="mt-3 text-orange-400 text-sm font-bold animate-pulse">Signal Reversed via Loss-Streak Logic</div>}
              </div>
              {signal !== "WAIT" && (
                <div className="border-t border-slate-800 pt-4">
                  <p className="text-xs text-slate-400 text-center mb-3">Log outcome to train the live OTC brain:</p>
                  <div className="grid grid-cols-2 gap-3">
                    <button onClick={() => logOutcome("WIN")} className="py-3 bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-500">WIN</button>
                    <button onClick={() => logOutcome("LOSS")} className="py-3 bg-red-600 text-white font-bold rounded-lg hover:bg-red-500">LOSS</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
