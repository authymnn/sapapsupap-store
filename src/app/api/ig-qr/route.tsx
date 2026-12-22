import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { verifyIgQrCardSignature } from "@/lib/ig-qr-card";
import { buildThaiQrWithAmount } from "@/lib/thai-qr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface LoadedAssets {
  notoRegular: ArrayBuffer;
  notoBold: ArrayBuffer;
  jakartaRegular: ArrayBuffer;
  jakartaBold: ArrayBuffer;
  logoDataUrl: string | null;
}

let cachedAssets: LoadedAssets | null = null;

function readFileAsArrayBuffer(filePath: string): ArrayBuffer {
  const buf = fs.readFileSync(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function loadAssets(): LoadedAssets {
  if (cachedAssets) return cachedAssets;
  const fontsDir = path.join(process.cwd(), "src", "assets", "fonts");
  const logoPath = path.join(process.cwd(), "public", "logo.jpg");

  let logoDataUrl: string | null = null;
  try {
    if (fs.existsSync(logoPath)) {
      logoDataUrl = `data:image/jpeg;base64,${fs.readFileSync(logoPath).toString("base64")}`;
    }
  } catch {
    logoDataUrl = null;
  }

  cachedAssets = {
    notoRegular: readFileAsArrayBuffer(path.join(fontsDir, "NotoSansThai-Regular.ttf")),
    notoBold: readFileAsArrayBuffer(path.join(fontsDir, "NotoSansThai-Bold.ttf")),
    jakartaRegular: readFileAsArrayBuffer(path.join(fontsDir, "PlusJakartaSans-Regular.ttf")),
    jakartaBold: readFileAsArrayBuffer(path.join(fontsDir, "PlusJakartaSans-Bold.ttf")),
    logoDataUrl,
  };
  return cachedAssets;
}

/**
 * Generates a crisp, scannable 760x1060 PNG Thai QR Payment Card (Krungthai Tung Ngern)
 * supporting both single items and combined multi-item F-queue bundles!
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const code = (searchParams.get("code") || "").trim().slice(0, 96);
  const priceStr = (searchParams.get("price") || "0").trim();
  const shipStr = (searchParams.get("ship") || "40").trim();
  const qStr = (searchParams.get("q") || "1").trim();
  const countStr = (searchParams.get("count") || "1").trim();
  const title = (searchParams.get("title") || "").trim().slice(0, 52);
  const addr = (searchParams.get("addr") || "").trim().slice(0, 120);
  const sig = searchParams.get("sig");

  if (
    !code ||
    !verifyIgQrCardSignature(
      { code, price: priceStr, ship: shipStr, q: qStr, count: countStr, title, ...(addr ? { addr } : {}) },
      sig
    )
  ) {
    return NextResponse.json({ error: "Invalid QR signature" }, { status: 403 });
  }

  const basePayload = process.env.TUNGNGERN_QR_PAYLOAD?.trim();
  if (!basePayload) {
    return NextResponse.json(
      { error: "TUNGNGERN_QR_PAYLOAD is not configured" },
      { status: 503 }
    );
  }

  const subtotalPrice = Math.max(0, Math.round(Number(priceStr) || 0));
  const shipFee = Math.max(0, Math.min(500, Math.round(Number(shipStr) || 40)));
  const queueNum = Math.max(1, Math.min(99, Math.round(Number(qStr) || 1)));
  const itemCount = Math.max(1, Math.min(50, Math.round(Number(countStr) || 1)));
  const grandTotal = subtotalPrice > 0 ? subtotalPrice + shipFee : null;

  const codeList = code
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const isMulti = itemCount > 1 || codeList.length > 1;
  const displayCount = Math.max(itemCount, codeList.length);
  const visibleCodes = codeList.slice(0, 4);
  const extraCodesCount = Math.max(0, codeList.length - visibleCodes.length);

  const built = buildThaiQrWithAmount(
    basePayload,
    grandTotal,
    grandTotal !== null ? "dynamic" : "original"
  );

  const qrDataUrl = await QRCode.toDataURL(built.payload, {
    width: 440,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#000000",
      light: "#FFFFFF",
    },
  });

  const assets = loadAssets();

  const imgRes = new ImageResponse(
    (
      <div
        style={{
          width: "760px",
          height: "1060px",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#FAF8F4",
          fontFamily: "'Noto Sans Thai', 'Plus Jakarta Sans', sans-serif",
          color: "#181715",
          padding: "28px",
        }}
      >
        {/* Top Dark Boutique Header */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "#181715",
            color: "#FFFFFF",
            borderRadius: "24px",
            padding: "20px 26px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "16px" }}>
            {assets.logoDataUrl ? (
              <img
                src={assets.logoDataUrl}
                width={58}
                height={58}
                alt="logo"
                style={{
                  borderRadius: "14px",
                  border: "2px solid #44403C",
                  objectFit: "cover",
                }}
              />
            ) : null}
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  fontSize: "24px",
                  fontWeight: 700,
                  letterSpacing: "0.04em",
                }}
              >
                SAPAPSUPAP.STORE
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "17px",
                  color: "#D6D3D1",
                  marginTop: "2px",
                }}
              >
                สภาพสุภาพ.สโตร์ · ชำระเงินด้วย QR ถุงเงิน
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: isMulti ? "#10B981" : queueNum === 1 ? "#F59E0B" : "#10B981",
              color: "#111110",
              borderRadius: "999px",
              padding: "10px 22px",
              fontSize: "22px",
              fontWeight: 700,
            }}
          >
            {isMulti ? `รวม ${displayCount} ชิ้น` : `คิว ${queueNum}`}
          </div>
        </div>

        {/* Item Info Strip */}
        <div
          style={{
            display: "flex",
            flexDirection: isMulti ? "column" : "row",
            alignItems: isMulti ? "flex-start" : "center",
            justifyContent: "space-between",
            backgroundColor: "#FFFFFF",
            border: "2px solid #E6E0D5",
            borderRadius: "20px",
            padding: "16px 24px",
            marginTop: "18px",
            gap: isMulti ? "10px" : "12px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", maxWidth: isMulti ? "660px" : "500px" }}>
            <div style={{ display: "flex", fontSize: "15px", color: "#78716C", fontWeight: 700 }}>
              {isMulti
                ? `สรุปรวมยอดสินค้าทั้งหมด ${displayCount} ชิ้น (ค่าส่งเหมาครั้งเดียว)`
                : `รายการที่คุณจองได้สิทธิ์คิวที่ ${queueNum}`}
            </div>
            {!isMulti ? (
              <div
                style={{
                  display: "flex",
                  fontSize: "22px",
                  fontWeight: 700,
                  color: "#181715",
                  marginTop: "2px",
                }}
              >
                {title ? title : `สินค้าสภาพสุภาพ รหัส ${code}`}
              </div>
            ) : null}
          </div>

          {isMulti ? (
            <div style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: "8px" }}>
              {visibleCodes.map((c) => (
                <div
                  key={c}
                  style={{
                    display: "flex",
                    backgroundColor: "#181715",
                    color: "#FFFFFF",
                    borderRadius: "12px",
                    padding: "6px 16px",
                    fontSize: "20px",
                    fontWeight: 700,
                  }}
                >
                  {c}
                </div>
              ))}
              {extraCodesCount > 0 ? (
                <div
                  style={{
                    display: "flex",
                    backgroundColor: "#E7E5E4",
                    color: "#181715",
                    borderRadius: "12px",
                    padding: "6px 14px",
                    fontSize: "18px",
                    fontWeight: 700,
                  }}
                >
                  +{extraCodesCount} ตัว
                </div>
              ) : null}
            </div>
          ) : (
            <div
              style={{
                display: "flex",
                backgroundColor: "#181715",
                color: "#FFFFFF",
                borderRadius: "14px",
                padding: "10px 20px",
                fontSize: "24px",
                fontWeight: 700,
              }}
            >
              {code}
            </div>
          )}
        </div>

        {/* Center Scannable Thai QR Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            backgroundColor: "#FFFFFF",
            border: "2px solid #E6E0D5",
            borderRadius: "26px",
            marginTop: "18px",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              width: "100%",
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: "#003D6A",
              color: "#FFFFFF",
              padding: "12px 20px",
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "0.04em",
            }}
          >
            THAI QR PAYMENT · ถุงเงิน กรุงไทย
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              padding: "14px 24px 14px 24px",
              width: "100%",
            }}
          >
            <img
              src={qrDataUrl}
              width={368}
              height={368}
              alt="Thai QR Payment"
              style={{ display: "flex" }}
            />

            <div
              style={{
                display: "flex",
                fontSize: "19px",
                fontWeight: 700,
                color: "#181715",
                marginTop: "6px",
              }}
            >
              บัญชีร้าน: น.ส. ญาณิศา เนื่องโนราช (สภาพสุภาพ.สโตร์)
            </div>
          </div>
        </div>

        {/* Total Price Box */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "#ECFDF5",
            border: "2px solid #A7F3D0",
            borderRadius: "20px",
            padding: "14px 24px",
            marginTop: "14px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: "17px", fontWeight: 700, color: "#065F46" }}>
              {grandTotal !== null ? "ยอดโอนสุทธิ (ยอดขึ้นอัตโนมัติ)" : "สแกนเพื่อชำระเงิน"}
            </div>
            <div style={{ display: "flex", fontSize: "15px", color: "#047857", marginTop: "2px" }}>
              {grandTotal !== null
                ? `สินค้า ${displayCount} ชิ้น ${subtotalPrice.toLocaleString()} บาท + ค่าส่ง ${shipFee.toLocaleString()} บาท`
                : `ค่าส่งเหมา ${shipFee.toLocaleString()} บาท`}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              fontSize: "34px",
              fontWeight: 700,
              color: "#064E3B",
            }}
          >
            {grandTotal !== null ? `${grandTotal.toLocaleString()} บาท` : "ระบุยอด"}
          </div>
        </div>

        {/* Bottom Steps Instruction Box — 2 Modes: Returning Customer (Saved Address) vs New Customer */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            backgroundColor: "#F3EFE8",
            border: "2px solid #DFD8CC",
            borderRadius: "20px",
            padding: addr ? "14px 24px" : "18px 24px",
            marginTop: "14px",
            gap: addr ? "8px" : "12px",
          }}
        >
          <div style={{ display: "flex", fontSize: "19px", fontWeight: 700, color: "#181715" }}>
            โอนแล้วส่งกลับในแชท IG
          </div>

          <div style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "14px" }}>
            <div
              style={{
                display: "flex",
                width: "38px",
                height: "38px",
                borderRadius: "999px",
                backgroundColor: "#181715",
                color: "#FFFFFF",
                fontSize: "22px",
                fontWeight: 700,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              1
            </div>
            <div style={{ display: "flex", fontSize: "20px", fontWeight: 700, color: "#181715" }}>
              แนบสลิปโอนเงิน
            </div>
          </div>

          {addr ? (
            <div style={{ display: "flex", flexDirection: "row", alignItems: "flex-start", gap: "14px" }}>
              <div
                style={{
                  display: "flex",
                  width: "38px",
                  height: "38px",
                  borderRadius: "999px",
                  backgroundColor: "#065F46",
                  color: "#FFFFFF",
                  fontSize: "22px",
                  fontWeight: 700,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  marginTop: "2px",
                }}
              >
                2
              </div>
              <div style={{ display: "flex", flexDirection: "column", maxWidth: "590px" }}>
                <div style={{ display: "flex", fontSize: "17px", fontWeight: 700, color: "#181715", lineHeight: "1.35" }}>
                  {`ที่อยู่จัดส่ง: ${addr}`}
                </div>
                <div style={{ display: "flex", fontSize: "14px", color: "#57534E", marginTop: "2px" }}>
                  (เปลี่ยนที่อยู่จัดส่ง ทิ้งที่อยู่ใหม่หรือแจ้งแอดมินได้เลยครับ)
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "14px" }}>
              <div
                style={{
                  display: "flex",
                  width: "38px",
                  height: "38px",
                  borderRadius: "999px",
                  backgroundColor: "#181715",
                  color: "#FFFFFF",
                  fontSize: "22px",
                  fontWeight: 700,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                2
              </div>
              <div style={{ display: "flex", fontSize: "20px", fontWeight: 700, color: "#181715" }}>
                พิมพ์ ชื่อ · ที่อยู่ · รหัสไปรษณีย์ · เบอร์โทร
              </div>
            </div>
          )}
        </div>
      </div>
    ),
    {
      width: 760,
      height: 1060,
      fonts: [
        {
          name: "Noto Sans Thai",
          data: assets.notoRegular,
          weight: 400,
          style: "normal",
        },
        {
          name: "Noto Sans Thai",
          data: assets.notoBold,
          weight: 700,
          style: "normal",
        },
        {
          name: "Plus Jakarta Sans",
          data: assets.jakartaRegular,
          weight: 400,
          style: "normal",
        },
        {
          name: "Plus Jakarta Sans",
          data: assets.jakartaBold,
          weight: 700,
          style: "normal",
        },
      ],
    }
  );

  imgRes.headers.set("Cache-Control", "public, max-age=3600, s-maxage=3600");
  return imgRes;
}
