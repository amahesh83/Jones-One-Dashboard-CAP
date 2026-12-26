using { jod.core } from './core-project-costs';
using { jod.mart.Versions } from './mart';

namespace jod.mart;

// The rows of the project report's files, of checked versions only. The files hold what the build stored.

// One project in one company: the figures of the report's list.
@jod.measure: 'project-costs'
view ProjectCostProjects as select from core.ProjectCostTotals as total
  inner join Versions as batch on batch.load_id = total.load_id and batch.measure = 'project-costs' and batch.status = 'checked'
  inner join core.ProjectCostBuilds as build on build.load_id = total.load_id
{
  key batch.version,
  key total.company_code,
  key total.project,
      total.project_number,
      total.project_name,
      build.fiscal_year,
      'EUR' as currency : String(3),
      total.revenue,
      total.cost,
      total.margin,
      total.margin_percent,
      total.revenue_year,
      total.cost_year,
      total.margin_year,
      total.margin_percent_year,
      total.requisition,
      total.purchase_order
} where total.wbs = '';

// One WBS element, cost element and fiscal year, with what names them.
@jod.measure: 'project-costs'
view ProjectCostLineRows as select from core.ProjectCostLines as line
  inner join Versions as batch on batch.load_id = line.load_id and batch.measure = 'project-costs' and batch.status = 'checked'
  inner join core.ProjectCostTotals as element on element.load_id = line.load_id and element.company_code = line.company_code
    and element.project = line.project and element.wbs = line.wbs
  left join core.ProjectCostElements as used on used.load_id = line.load_id and used.company_code = line.company_code
    and used.cost_element = line.cost_element
{
  key batch.version,
  key line.company_code,
  key line.project,
  key line.wbs,
  key line.cost_element,
  key line.fiscal_year,
      element.project_number,
      element.project_name,
      element.wbs_id as wbs_number,
      element.wbs_name,
      used.name as cost_element_name,
      used.group_name as cost_group_name,
      'EUR' as currency : String(3),
      line.revenue,
      line.cost,
      line.requisition,
      line.purchase_order
};
