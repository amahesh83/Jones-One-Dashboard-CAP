// RAW: SAP rows as copied, kept per load (decision 6). Field names and text formats are SAP's:
// dates stay YYYYMMDD text (00000000 included), amounts stay as stored (see load/synthetic/README.md).
namespace jod.raw;

type Amount   : Decimal(23, 2);
type Quantity : Decimal(13, 3);

// One row per load. The load job sets source and client; no caller can.
entity Loads {
  key load_id   : String(36);
      source    : String(20) not null;
      client    : String(3) not null;
      loaded_at : Timestamp not null;
}

aspect Loaded {
  key load_id : String(36);
      source  : String(20) not null;
}

entity T001 : Loaded {
  key MANDT : String(3); key BUKRS : String(4);
  BUTXT : String(25); WAERS : String(5); PERIV : String(4);
}

entity TCURX : Loaded {
  key CURRKEY : String(5);
  CURRDEC : Integer;
}

entity TCURF : Loaded {
  key MANDT : String(3); key KURST : String(4); key FCURR : String(5); key TCURR : String(5); key GDATU : String(8);
  FFACT : Decimal(9, 0); TFACT : Decimal(9, 0);
}

entity TBSL : Loaded {
  key MANDT : String(3); key BSCHL : String(2);
  KOART : String(1); SHKZG : String(1); XZAHL : String(1);
}

// Special G/L indicator names: account type (K vendor, D customer) and the indicator code.
entity T074T : Loaded {
  key MANDT : String(3); key SPRAS : String(1); key KOART : String(1); key SHBKZ : String(1);
  KTEXT : String(20); LTEXT : String(50);
}

// Purchasing-group text.
entity T024 : Loaded {
  key MANDT : String(3); key EKGRP : String(3);
  EKNAM : String(18);
}

// Purchase requisitions (no creator fields ERNAM/AFNAM).
entity EBAN : Loaded {
  key MANDT : String(3); key BANFN : String(10); key BNFPO : String(5);
  ERDAT : String(8); EKGRP : String(3); PREIS : Amount; WAERS : String(5); BEDAT : String(8); LOEKZ : String(1); MENGE : Quantity;
}

entity LFA1 : Loaded {
  key MANDT : String(3); key LIFNR : String(10);
  NAME1 : String(35);
}

entity RBKP : Loaded {
  key MANDT : String(3); key BELNR : String(10); key GJAHR : String(4);
  BUKRS : String(4); LIFNR : String(10); BUDAT : String(8); WAERS : String(5);
  RBSTAT : String(1); XRECH : String(1); STBLG : String(10);
}

entity RSEG : Loaded {
  key MANDT : String(3); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(6);
  EBELN : String(10); EBELP : String(5); SHKZG : String(1); WRBTR : Amount;
}

entity RBCO : Loaded {
  key MANDT : String(3); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(6); key COBL_NR : String(4);
  SHKZG : String(1); WRBTR : Amount;
}

entity BKPF : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4);
  BLART : String(2); BUDAT : String(8); WAERS : String(5); AWTYP : String(5); AWKEY : String(20); STBLG : String(10);
}

entity BSEG : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  KOART : String(1); SHKZG : String(1); WRBTR : Amount; DMBTR : Amount;
}

// Open (BSIK) and cleared (BSAK) vendor items share one layout.
aspect VendorItem : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  LIFNR : String(10); UMSKZ : String(1); AUGDT : String(8); AUGBL : String(10); BSCHL : String(2); SHKZG : String(1);
  WAERS : String(5); WRBTR : Amount; WMWST : Amount; DMBTR : Amount; MWSTS : Amount;
  EBELN : String(10); EBELP : String(5); MWSKZ : String(2); REBZG : String(10); WSKTO : Amount;
}

entity BSIK : VendorItem {}
entity BSAK : VendorItem {}

// Customer items (down payments and ordinary items): F = down payment request, M = normal retentions, blank = ordinary.
// Open (BSID) and cleared (BSAD) customer items share one layout. Only columns that exist on
// SAP's BSID/BSAD: no vendor-item columns such as EBELN, WMWST, MWSTS, MWSKZ, REBZG or WSKTO.
aspect CustomerItem : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  KUNNR : String(10); UMSKZ : String(1); AUGDT : String(8); AUGBL : String(10); BSCHL : String(2); SHKZG : String(1);
  WAERS : String(5); WRBTR : Amount; DMBTR : Amount;
}

// Open customer items
entity BSID : CustomerItem {}
// Cleared customer items
entity BSAD : CustomerItem {}

// Material document items (goods movements): key is the material document number, its year and the item.
entity MSEG : Loaded {
  key MANDT : String(3); key MBLNR : String(10); key MJAHR : String(4); key ZEILE : String(4);
  EBELN : String(10); EBELP : String(5); ZEKKN : String(2); BWART : String(3); SHKZG : String(1);
  MENGE : Quantity; WAERS : String(5); DMBTR : Amount;
  SMBLN : String(10); SJAHR : String(4); SMBLP : String(4);
}

entity EKKO : Loaded {
  key MANDT : String(3); key EBELN : String(10);
  BUKRS : String(4); LIFNR : String(10); BSTYP : String(1); BSART : String(4); WAERS : String(5); BEDAT : String(8);
  WKURS : Decimal(9, 5); MEMORY : String(1); FRGRL : String(1); EKGRP : String(3); ERNAM : String(12);
}

entity EKPO : Loaded {
  key MANDT : String(3); key EBELN : String(10); key EBELP : String(5);
  NETWR : Amount; NETPR : Amount; PEINH : Decimal(5, 0); MENGE : Quantity;
  LOEKZ : String(1); RETPO : String(1); ELIKZ : String(1); EREKZ : String(1); REPOS : String(1); WEPOS : String(1);
  VRTKZ : String(1);
}

entity EKBE : Loaded {
  key MANDT : String(3); key EBELN : String(10); key EBELP : String(5); key ZEKKN : String(2); key VGABE : String(1);
  key GJAHR : String(4); key BELNR : String(10); key BUZEI : String(6);
  BUDAT : String(8); SHKZG : String(1); WAERS : String(5); WRBTR : Amount; DMBTR : Amount; HSWAE : String(5);
  BPMNG : Quantity; MENGE : Quantity;
}

// Account-assignment fields (SAP EKKN): asset, order, network, project and CO keys. Loaded because
// QAS/DEV assignment categories include asset, order, network and project; carried, never guessed.
entity EKKN : Loaded {
  key MANDT : String(3); key EBELN : String(10); key EBELP : String(5); key ZEKKN : String(2);
  MENGE : Quantity; VPROZ : Decimal(3, 1); NETWR : Amount; KOSTL : String(10); PS_PSP_PNR : String(24); SAKTO : String(10);
  ANLN1 : String(12); ANLN2 : String(4); AUFNR : String(12); NPLNR : String(12); PRCTR : String(10); KOKRS : String(4);
  KBLNR : String(10); KBLPOS : String(3); PROJN : String(24); KSTRG : String(12); FIPOS : String(14); FISTL : String(16);
  GEBER : String(10); GRANT_NBR : String(20); FKBER : String(16); LSTAR : String(6); VBELN : String(10);
  VBELP : String(6); PRZNR : String(12);
}

entity EKET : Loaded {
  key MANDT : String(3); key EBELN : String(10); key EBELP : String(5); key ETENR : String(4);
  EINDT : String(8); MENGE : Quantity;
}

// Down-payment chain add-on: /SAPPCE/TDPC01, 20 and 21.
entity SAPPCE_TDPC01 : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key DPCNR : String(10);
  DPCTP : String(4); KOART : String(1); EBELN : String(10); EBELP : String(5); LIFNR : String(10); WAERS : String(5);
}

entity SAPPCE_TDPC20 : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key DPCNR : String(10); key DCPNR : String(10); key DPNRB : String(4);
  DPVTP : String(3); DPCDT : String(2); DOC_STAT : String(1); PSTNG_DATE : String(8);
  OBJ_TYPE : String(10); OBJ_KEY : String(32); STONR : String(10);
}

entity SAPPCE_TDPC21 : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key DPCNR : String(10); key DCPNR : String(10); key DPNRB : String(4);
  key DPNRS : String(4);
  DPCPT : String(1); SHKZG : String(1); SP_GL_IND : String(1); CURRENCY : String(5); AMT_DOCCUR_NET : Amount;
  AMT_DOCCUR_GROSS : Amount;
}
