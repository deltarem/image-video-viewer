"use client";

import { useState } from "react";

export function PickerButton() {
  const [result, setResult] = useState("");
  async function pick(exe: string) {
    setResult("waiting");
    const res = await fetch(`/api/spike/s1/pick?exe=${exe}`, { method: "POST" });
    setResult(JSON.stringify(await res.json()));
  }
  const big = { padding: "24px 32px", fontSize: 18, margin: 8 };
  return (
    <div>
      <button id="pick-pwsh" style={big} onClick={() => pick("pwsh")}>
        Choose root folder (pwsh)
      </button>
      <button id="pick-powershell" style={big} onClick={() => pick("powershell")}>
        Choose root folder (powershell)
      </button>
      <pre id="result">{result}</pre>
    </div>
  );
}
