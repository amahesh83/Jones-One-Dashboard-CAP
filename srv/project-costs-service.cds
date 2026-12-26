// The project cost and margin report, a draft (docs/measures/project-costs.md). Actions, so that nothing a person asks
// for stays in the address. An action gets none of the checks the measure services share on READ: the handler makes
// each one itself. A project belongs to one company, and a person sees only the companies they hold.
using { jod.mart } from '../db/mart-project-costs';

@path    : 'project-costs'
@requires: 'DASH_Viewer'
@impl    : './project-costs-service.ts'
service ProjectCostsService {
  // EUR, exact decimal text with two places. Margin is revenue less actual cost; its percentage is empty when revenue
  // is zero or less. Commitment is what is dated up to the fiscal year (its years add up, later years are not read),
  // orders and requisitions apart, and is in no margin.
  type Figures {
    revenue             : String;  // to the end of the fiscal year, as the three below
    cost                : String;
    margin              : String;
    margin_percent      : String;
    revenue_year        : String;  // of the fiscal year, as the three below
    cost_year           : String;
    margin_year         : String;
    margin_percent_year : String;
    requisition         : String;
    purchase_order      : String;
  }
  type OtherPostings {
    company_code : String(4);
    postings     : Integer;
    amount       : String;         // as SAP stores it, without a turned sign
  }
  // What the build could put in no figure.
  type LeftOut {
    unmatched_rows    : Integer;   // project totals whose WBS element is not in the load
    unplaced_elements : Integer;   // WBS elements with no company
    other_postings    : many OtherPostings; // neither cost nor revenue, of the companies asked for
  }
  type ProjectRow : Figures {
    company_code   : String(4);
    project        : String(8);   // asks for the project
    project_number : String(30);
    project_name   : String(40);
  }
  // Of every project of one company, whatever the search and the page. There is no total across companies.
  type CompanyTotal : Figures {
    company_code : String(4);
    projects     : Integer;
  }
  type Projects {
    state          : String(8);    // READY
    version        : Integer;
    published_at   : Timestamp;
    fiscal_year    : String(4);
    groups_state   : String(16);   // READY, NOT_SET, NOT_FOUND or AMBIGUOUS
    left_out       : LeftOut;
    companies      : many String(4);
    totals         : many CompanyTotal;
    total_projects : Integer;      // that the search finds
    rows           : many ProjectRow;
    next_marker    : String;       // empty on the last page
  }
  type WbsRow : Figures {
    wbs        : String(8);
    wbs_number : String(24);
    wbs_name   : String(40);
  }
  type ElementRow : Figures {
    cost_element : String(24);
    name         : String(40);
  }
  type GroupRow : Figures {
    group_code : String(34);      // empty: in no group; SEVERAL: in more than one, counted once, here
    group_name : String(255);
    elements   : many ElementRow;
  }
  type Project {
    state            : String(8); // READY, or WAITING when the stored lines and totals disagree
    version          : Integer;
    published_at     : Timestamp;
    fiscal_year      : String(4);
    groups_state     : String(16);
    left_out         : LeftOut;
    company_code     : String(4);
    project          : String(8);
    project_number   : String(30);
    project_name     : String(40);
    // This company's part of the project: a project with elements in two companies has one part in each.
    total            : Figures;
    wbs              : many WbsRow;
    cost_groups      : many GroupRow; // actual cost and commitment, of the chosen element or all of the company's
    revenue_elements : many ElementRow;
  }

  // One stored line of this report's build: a WBS element and cost element in the loaded fiscal year. These are the
  // lines behind the year figures; individual SAP postings, months and periods are not kept.
  type CostLine {
    wbs            : String(8);
    wbs_number     : String(24);
    wbs_name       : String(40);
    cost_element   : String(24);
    name           : String(40);
    group_code     : String(34);   // empty: in no group; SEVERAL: in more than one
    group_name     : String(255);
    fiscal_year    : String(4);
    revenue        : String;
    cost           : String;
    requisition    : String;
    purchase_order : String;
  }
  type CostLines {
    state          : String(8); // READY, or WAITING when the stored lines and totals disagree
    version        : Integer;
    published_at   : Timestamp;
    fiscal_year    : String(4);
    company_code   : String(4);
    project        : String(8);
    project_number : String(30);
    project_name   : String(40);
    wbs            : String(8); // empty: every element of the project
    total_lines    : Integer;
    rows           : many CostLine;
    next_marker    : String;    // empty on the last page
  }

  // A purchase order line of the fiscal year booked on a WBS element: the part of it that is on that element, in the
  // order's currency. These do not add up to the project's figures, which also hold cost without an order.
  type OrderLine {
    company_code    : String(4);  // of the order, which can differ from the project's
    document_number : String(10);
    item            : String(5);
    document_date   : Date;
    supplier_code   : String(10);
    supplier_name   : String(35); // absent without the names roles
    currency        : String(3);
    net             : String;
    received        : String;     // empty: the part on this element cannot be worked out, as the three below
    invoiced        : String;
    open            : String;
    shared          : Boolean;    // the line is booked elsewhere too, and only this element's part is shown
    deleted         : Boolean;    // a deleted line counts at what was received or invoiced before
  }
  type OrderLines {
    state        : String(16);    // READY, or NOT_AVAILABLE when the load has no allocation of order lines
    version      : Integer;
    published_at : Timestamp;
    fiscal_year  : String(4);
    total_lines  : Integer;       // in the companies the person holds
    hidden_lines : Integer;       // in companies the person does not hold: the number alone
    rows         : many OrderLine;
    next_marker  : String;        // empty on the last page
  }

  // What a person types has no length here: the handler checks it, so that no refusal repeats it.
  action projects(companies : String, expected_version : Integer, search : String, order_by : String, top : Integer,
    marker : String) returns Projects;
  action project(company : String, project : String, wbs : String, expected_version : Integer) returns Project;
  action lines(company : String, project : String, wbs : String, expected_version : Integer, marker : String) returns CostLines;
  action orderLines(company : String, project : String, wbs : String, expected_version : Integer, marker : String) returns OrderLines;

  // The report as files, of every project of the companies asked for. The rows are not read as entities.
  @readonly entity ProjectFile as projection on mart.ProjectCostProjects;
  @readonly entity LineFile as projection on mart.ProjectCostLineRows;
  function exportProjectFile(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
  function exportLineFile(companies : String, format : String, expected_version : Integer)
    returns @Core.MediaType: 'application/octet-stream' LargeBinary;
}

// Names are in a file only for the roles that may see names, as in every report's files.
annotate ProjectCostsService.ProjectFile with @(
  jod.export.measure   : 'project-costs',
  jod.export.view      : 'Project margin (draft): projects',
  jod.export.definition: 'Draft, not reconciled to SAP. Revenue, actual cost and margin of each project to the end of the fiscal year and in it, in EUR as SAP stores them. Requisitions and purchase orders are dated up to that year and are in no margin. Not a consolidated margin: sales and costs between group companies are included. Contract value, costs to come and a projected margin are not included.',
  jod.export.file      : 'project-margin',
  jod.export.order     : ['company_code', 'project'],
  jod.export.columns   : ['company_code', 'project_number', 'project_name', 'fiscal_year', 'currency', 'revenue', 'cost', 'margin',
    'margin_percent', 'revenue_year', 'cost_year', 'margin_year', 'margin_percent_year', 'requisition', 'purchase_order']
) {
  project_name        @jod.name: true;
  revenue             @jod.currency: 'currency';
  cost                @jod.currency: 'currency';
  margin              @jod.currency: 'currency';
  margin_percent      @jod.number: true;
  revenue_year        @jod.currency: 'currency';
  cost_year           @jod.currency: 'currency';
  margin_year         @jod.currency: 'currency';
  margin_percent_year @jod.number: true;
  requisition         @jod.currency: 'currency';
  purchase_order      @jod.currency: 'currency';
};

annotate ProjectCostsService.LineFile with @(
  jod.export.measure   : 'project-costs',
  jod.export.view      : 'Project margin (draft): cost and revenue by WBS element, cost element and fiscal year',
  jod.export.definition: 'Draft, not reconciled to SAP. Posted revenue and actual cost by fiscal year, in EUR as SAP stores them. Requisitions and purchase orders are of the same year and are in no margin. Sales and costs between group companies are included.',
  jod.export.file      : 'project-margin-lines',
  jod.export.order     : ['company_code', 'project', 'wbs', 'cost_element', 'fiscal_year'],
  jod.export.columns   : ['company_code', 'project_number', 'project_name', 'wbs_number', 'wbs_name', 'cost_element',
    'cost_element_name', 'cost_group_name', 'fiscal_year', 'currency', 'revenue', 'cost', 'requisition', 'purchase_order']
) {
  project_name      @jod.name: true;
  wbs_name          @jod.name: true;
  cost_element_name @jod.name: true;
  cost_group_name   @jod.name: true;
  revenue           @jod.currency: 'currency';
  cost              @jod.currency: 'currency';
  requisition       @jod.currency: 'currency';
  purchase_order    @jod.currency: 'currency';
}
