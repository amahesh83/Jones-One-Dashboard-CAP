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
  RCOMP : String(6); LAND1 : String(3); KTOPL : String(4);
}

entity TCURX : Loaded {
  key CURRKEY : String(5);
  CURRDEC : Integer;
}

entity TCURF : Loaded {
  key MANDT : String(3); key KURST : String(4); key FCURR : String(5); key TCURR : String(5); key GDATU : String(8);
  FFACT : Decimal(9, 0); TFACT : Decimal(9, 0);
  ABWCT : String(4); ABWGA : String(8); // an alternative rate type SAP points this pair to, and from when
}

// Exchange rates and rate types: the whole client, every type, year and direction. A rate stays in force until a newer
// one, so a year filter would lose the rates in force on 1 January.
entity TCURR : Loaded {
  key MANDT : String(3); key KURST : String(4); key FCURR : String(5); key TCURR : String(5); key GDATU : String(8);
  UKURS : Decimal(9, 5); FFACT : Decimal(9, 0); TFACT : Decimal(9, 0);
}

entity TCURV : Loaded {
  key MANDT : String(3); key KURST : String(4);
  XINVR : String(1); BWAER : String(5); XBWRL : String(1); GKUZU : String(4); BKUZU : String(4);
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
  VBUND : String(6); LAND1 : String(3); KTOKK : String(4); KUNNR : String(10);
}

// Customers found in the year's customer items. Master data: today's values, not those of the loaded year.
entity KNA1 : Loaded {
  key MANDT : String(3); key KUNNR : String(10);
  NAME1 : String(35); LAND1 : String(3); VBUND : String(6); KTOKD : String(4); LIFNR : String(10);
}

// G/L account names (English) for the charts of accounts of the loaded companies.
entity SKAT : Loaded {
  key MANDT : String(3); key SPRAS : String(1); key KTOPL : String(4); key SAKNR : String(10);
  TXT50 : String(50);
}

// The internal-vendor classification: the characteristic's number, then its value for each supplier.
entity CABN : Loaded {
  key MANDT : String(3); key ATINN : String(10); key ADZHL : String(4);
  ATNAM : String(30);
}

entity AUSP : Loaded {
  key MANDT : String(3); key OBJEK : String(50); key ATINN : String(10); key ATZHL : String(3); key MAFID : String(1);
  key KLART : String(3); key ADZHL : String(4);
  ATWRT : String(30); LKENZ : String(1); DATUV : String(8);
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
  XBLNR : String(16); BVORG : String(16); BKTXT : String(25); BLDAT : String(8); TCODE : String(20);
  WWERT : String(8); // translation date: the rate date of accounting documents
  HWAE2 : String(5); CURT2 : String(2); KURS2 : Decimal(9, 5); // second local currency, to check our EUR only
}

entity BSEG : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  KOART : String(1); SHKZG : String(1); WRBTR : Amount; DMBTR : Amount;
  HKONT : String(10); VBUND : String(6); KTOSL : String(3);
}

// Line text of intercompany documents only (load/plan.ts chooses them), so that the text of all other lines is not copied.
entity BSEG_TEXT : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  SGTXT : String(50);
}

// Open (BSIK) and cleared (BSAK) vendor items share one layout.
aspect VendorItem : Loaded {
  key MANDT : String(3); key BUKRS : String(4); key BELNR : String(10); key GJAHR : String(4); key BUZEI : String(3);
  LIFNR : String(10); UMSKZ : String(1); AUGDT : String(8); AUGBL : String(10); BSCHL : String(2); SHKZG : String(1);
  WAERS : String(5); WRBTR : Amount; WMWST : Amount; DMBTR : Amount; MWSTS : Amount;
  EBELN : String(10); EBELP : String(5); MWSKZ : String(2); REBZG : String(10); WSKTO : Amount;
  DMBE2 : Amount; MWST2 : Amount; // second local currency, to check our EUR only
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

// Project and WBS element masters. SAP keeps no fiscal year on them. No person fields are loaded.
entity PROJ : Loaded {
  key MANDT : String(3); key PSPNR : String(8);
  PSPID : String(24); POST1 : String(40); OBJNR : String(22); VBUKR : String(4);
}

entity PRPS : Loaded {
  key MANDT : String(3); key PSPNR : String(8);
  POSID : String(24); POST1 : String(40); OBJNR : String(22); PSPHI : String(8); PBUKR : String(4); STUFE : String(3);
  BELKZ : String(1); FAKKZ : String(1); LOEVM : String(1);
}

// Project totals: cost, revenue and commitment by object, ledger, fiscal year and cost element. WLPnn are in the ledger's currency,
// WTPnn in the transaction currency; 00 has no period. SAP's key flags are not checked, so every column that is not an
// amount is part of the key here: that cannot refuse two rows SAP holds apart.
entity RPSCO : Loaded {
  key MANDT : String(3); key OBJNR : String(22); key LEDNR : String(4); key WRTTP : String(2); key TRGKZ : String(2);
  key GJAHR : String(4); key ACPOS : String(24); key VORGA : String(4); key VERSN : String(3); key ABKAT : String(6);
  key GEBER : String(10); key TWAER : String(5); key PERBL : String(6); key BELTP : String(2);
  WLP00 : Amount; WLP01 : Amount; WLP02 : Amount; WLP03 : Amount; WLP04 : Amount; WLP05 : Amount;
  WLP06 : Amount; WLP07 : Amount; WLP08 : Amount; WLP09 : Amount; WLP10 : Amount; WLP11 : Amount;
  WLP12 : Amount; WLP13 : Amount; WLP14 : Amount; WLP15 : Amount; WLP16 : Amount;
  WTP00 : Amount; WTP01 : Amount; WTP02 : Amount; WTP03 : Amount; WTP04 : Amount; WTP05 : Amount;
  WTP06 : Amount; WTP07 : Amount; WTP08 : Amount; WTP09 : Amount; WTP10 : Amount; WTP11 : Amount;
  WTP12 : Amount; WTP13 : Amount; WTP14 : Amount; WTP15 : Amount; WTP16 : Amount;
}

// Cost element groups (SAP sets): the group, its text, the groups under it and the cost element ranges in it.
entity SETHEADER : Loaded {
  key MANDT : String(3); key SETCLASS : String(4); key SUBCLASS : String(12); key SETNAME : String(34);
  SETTYPE : String(1);
}

entity SETHEADERT : Loaded {
  key MANDT : String(3); key SETCLASS : String(4); key SUBCLASS : String(12); key SETNAME : String(34); key LANGU : String(1);
  DESCRIPT : String(40);
}

entity SETNODE : Loaded {
  key MANDT : String(3); key SETCLASS : String(4); key SUBCLASS : String(12); key SETNAME : String(34); key LINEID : String(10);
  SUBSETCLS : String(4); SUBSETSCLS : String(12); SUBSETNAME : String(34); SEQNR : Integer;
}

entity SETLEAF : Loaded {
  key MANDT : String(3); key SETCLASS : String(4); key SUBCLASS : String(12); key SETNAME : String(34); key LINEID : String(10);
  VALSIGN : String(1); VALOPTION : String(2); VALFROM : String(24); VALTO : String(24); SEQNR : Integer;
}

// Cost element names.
entity CSKU : Loaded {
  key MANDT : String(3); key SPRAS : String(1); key KTOPL : String(4); key KSTAR : String(10);
  KTEXT : String(20); LTEXT : String(40);
}
