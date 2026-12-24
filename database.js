
(function () {
  const tables = {
    customers: {
      table: 'customers',
      fields: {
        name: 'name',
        phone: 'phone',
        email: 'email',
        address: 'address'
      },
      fromRow: row => ({
        id: row.id,
        name: row.name,
        phone: row.phone || '',
        email: row.email || '',
        address: row.address || '',
        phoneVerificationStatus: row.phone_verification_status || 'unverified',
        phoneVerifiedAt: row.phone_verified_at || '',
        phoneVerifiedNumber: row.phone_verified_number || '',
        createdAt: row.created_at
      })
    },

    
quotations: {
  table: 'quotations',
  fields: {
    customerId: 'customer_id',
    number: 'quotation_number',
    title: 'title',
    amount: 'amount',
    validUntil: 'valid_until',
    description: 'description',
    paymentTerms: 'payment_terms',
    labourPercentage: 'labour_percentage',
    labourAmount: 'labour_amount',
    revisionOf: 'revision_of',
    notes: 'notes',
    status: 'status'
  },
  fromRow: row => ({
    id: row.id,
    customerId: row.customer_id,
    number: row.quotation_number || '',
    title: row.title || '',
    amount: Number(row.amount || 0),
    validUntil: row.valid_until || '',
    description: row.description || '',
    projectDescription: row.description || '',
    paymentTerms: row.payment_terms || '',
    labourPercentage: Number(row.labour_percentage || 0),
    labourAmount: Number(row.labour_amount || 0),
    revisionOf: row.revision_of || '',
    notes: row.notes || '',
    items: Array.isArray(row.quotation_items)
      ? row.quotation_items.map(item => ({
          id: item.id,
          name: item.item_name || '',
          description: item.description || '',
          quantity: Number(item.quantity),
          unitAmount: Number(item.unit_price),
          totalAmount: Number(item.line_total)
        }))
      : [],
    status: row.status || 'Draft',
    rejectionReason: row.rejection_reason || '',
    respondedAt: row.customer_response_at || '',
    createdAt: row.created_at
  })
},


    invoices: {
      table: 'invoices',
      fields: {
        customerId: 'customer_id',
        number: 'invoice_number',
        title: 'title',
        amount: 'amount',
        paid: 'amount_paid',
        dueDate: 'due_date',
        notes: 'notes',
        status: 'status'
      },
      fromRow: row => ({
        id: row.id,
        customerId: row.customer_id,
        number: row.invoice_number || '',
        title: row.title || '',
        amount: Number(row.amount || 0),
        paid: Number(row.amount_paid || 0),
        dueDate: row.due_date || '',
        notes: row.notes || '',
        status: row.status || 'Draft',
        createdAt: row.created_at
      })
    },

    projects: {
      table: 'projects',
      fields: {
        customerId: 'customer_id',
        title: 'project_name',
        status: 'status',
        startDate: 'start_date',
        dueDate: 'due_date',
        budget: 'budget'
      },
      fromRow: row => ({
        id: row.id,
        customerId: row.customer_id,
        title: row.project_name,
        status: row.status || 'Planning',
        startDate: row.start_date || '',
        dueDate: row.due_date || '',
        budget: Number(row.budget || 0),
        createdAt: row.created_at
      })
    },

    expenses: {
      table: 'expenses',
      fields: {
        title: 'description',
        category: 'category',
        amount: 'amount',
        date: 'date',
        projectId: 'project_id',
        notes: 'notes'
      },
      fromRow: row => ({
        id: row.id,
        title: row.description,
        category: row.category || '',
        amount: Number(row.amount || 0),
        date: row.date || '',
        projectId: row.project_id || '',
        notes: row.notes || '',
        createdAt: row.created_at
      })
    }
  };

  function client() {
    if (!window.supabaseClient) {
      throw new Error('Supabase is not connected.');
    }
    return window.supabaseClient;
  }

  function businessId() {
    const id = window.fundiFlowBusinessId;
    if (!id) throw new Error('Please sign in first.');
    return id;
  }

  function toRow(type, values) {
    const config = tables[type];
    if (!config) throw new Error('Unsupported record type.');

    const row = {};

    for (const [appField, dbField] of Object.entries(config.fields)) {
      if (values[appField] !== undefined) {
        row[dbField] = values[appField] === '' ? null : values[appField];
      }
    }

    row.business_id = businessId();
    return row;
  }

  
async function load(type) {
  const config = tables[type];
  if (!config) throw new Error('Unsupported record type.');

  const { data, error } = await client()
    .from(config.table)
    .select('*')
    .eq('business_id', businessId())
    .order('created_at', { ascending: false });

  if (error) throw error;

  const rows = data || [];

  // Load quotation items separately because they are stored
  // in their own database table.
  if (type === 'quotations' && rows.length > 0) {
    const quotationIds = rows.map(row => row.id);

    const { data: itemRows, error: itemError } = await client()
      .from('quotation_items')
      .select('*')
      .in('quotation_id', quotationIds);

    if (itemError) throw itemError;

    const itemsByQuotation = {};

    (itemRows || []).forEach(item => {
      if (!itemsByQuotation[item.quotation_id]) {
        itemsByQuotation[item.quotation_id] = [];
      }

      itemsByQuotation[item.quotation_id].push(item);
    });

    rows.forEach(row => {
      row.quotation_items = itemsByQuotation[row.id] || [];
    });
  }

  return rows.map(config.fromRow);
}

  async function loadAll() {
    const results = await Promise.all(
      Object.keys(tables).map(async type => [type, await load(type)])
    );

    const records = Object.fromEntries(results);

    // Technicians do not have invoice/payment visibility. Avoid requesting a
    // protected table for roles that are not entitled to financial records.
    if (window.fundiFlowRole === 'technician') {
      records.payments = [];
      return records;
    }

    const { data: payments, error } = await client()
      .from('payments')
      .select('*, invoices!inner(business_id)')
      .eq('invoices.business_id', businessId())
      .order('created_at', { ascending: false });

    if (error) throw error;

    records.payments = (payments || []).map(row => ({
      id: row.id,
      invoiceId: row.invoice_id,
      amount: Number(row.amount || 0),
      method: row.payment_method || '',
      reference: row.transaction_reference || '',
      verified: row.verified,
      createdAt: row.created_at
    }));

    return records;
  }

  async function create(type, values) {
    const config = tables[type];
    if (!config) throw new Error('Unsupported record type.');

    const { data, error } = await client()
      .from(config.table)
      .insert(toRow(type, values))
      .select()
      .single();

    if (error) {
      const message = String(error.message || error.details || '');
      const match = message.match(/FREE_LIMIT_REACHED:(customers|quotations|invoices|projects):?(\d+)?/i);
      if (match) {
        window.dispatchEvent(new CustomEvent('fundiflow:limit-reached', { detail: { feature: match[1].toLowerCase(), limit: Number(match[2] || 0) } }));
        const limitError = new Error(`Your Free monthly ${match[1]} allowance has been reached.`);
        limitError.code = 'FREE_LIMIT_REACHED';
        throw limitError;
      }
      throw error;
    }
    return config.fromRow(data);
  }

  async function saveDraftQuotation(values) {
    const items = (values.items || []).map(item => ({
  item_name: String(item.name || item.item_name || '').trim(),
  description: String(item.description || '').trim(),
  quantity: String(item.quantity),
  unit_price: String(item.unitAmount ?? item.unit_price)
}));

    const { data, error } = await client().rpc(
      'save_draft_quotation',
      {
        p_business_id: businessId(),
        p_customer_id: values.customerId,
        p_quotation_number: values.number || null,
        p_title: values.title,
        p_description: values.description || values.projectDescription || null,
        p_valid_until: values.validUntil || null,
        p_payment_terms: values.paymentTerms || null,
        p_notes: values.notes || null,
        p_labour_percentage: String(values.labourPercentage ?? '0'),
        p_items: items
      }
    );

    if (error) {
      const message = String(error.message || error.details || '');
      const match = message.match(/FREE_LIMIT_REACHED:(customers|quotations|invoices|projects):?(\d+)?/i);
      if (match) {
        window.dispatchEvent(new CustomEvent('fundiflow:limit-reached', { detail: { feature: match[1].toLowerCase(), limit: Number(match[2] || 0) } }));
        const limitError = new Error(`Your Free monthly ${match[1]} allowance has been reached.`);
        limitError.code = 'FREE_LIMIT_REACHED';
        throw limitError;
      }
      throw error;
    }
    if (!data || !data.success) {
      throw new Error('The quotation could not be saved.');
    }

    return data;
  }

  async function update(type, id, values) {
    const config = tables[type];
    if (!config) throw new Error('Unsupported record type.');

    const updates = toRow(type, values);
    delete updates.business_id;

    const { data, error } = await client()
      .from(config.table)
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId())
      .select()
      .single();

    if (error) throw error;
    return config.fromRow(data);
  }

  async function remove(type, id) {
    const config = tables[type];
    if (!config) throw new Error('Unsupported record type.');

    const { data, error } = await client()
      .from(config.table)
      .delete()
      .eq('id', id)
      .eq('business_id', businessId())
      .select('id')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Record not found or deletion not permitted.');

    return true;
  }

  async function invokeSubscriptionFunction(name, body) {
  const { data, error } = await client().functions.invoke(name, { body });

  if (error) {
    let message = error.message || "The subscription service could not be reached.";

    console.error("Subscription Edge Function error:", error);
    console.error("Error context:", error.context);

    const context = error.context;

    if (context && typeof context.json === "function") {
      try {
        const response = await context.clone().json();
        message = response.error || response.message || message;
      } catch (readError) {
        console.warn("Could not read Edge Function response:", readError);
      }
    } else if (context?.message) {
      message = context.message;
    }

    throw new Error(message);
  }

  if (!data || data.success !== true) {
    throw new Error(
      data?.error || "The subscription service did not confirm the request."
    );
  }

  return data;
}

  function startSubscriptionPayment(plan, transactionReference) {
    return invokeSubscriptionFunction('subscription-payment', {
      action: 'submit', plan, transaction_reference: transactionReference
    });
  }

  function submitFeatureUnlockPayment(feature, transactionReference) {
    return invokeSubscriptionFunction('feature-unlock-payment', {
      feature, transaction_reference: transactionReference
    });
  }

  async function verifyCustomerInvoicePayment(paymentId) {
    const { data, error } = await client().rpc('verify_customer_invoice_payment', {
      p_payment_id: paymentId
    });
    if (error) throw error;
    if (!data || data.success !== true) throw new Error(data?.error || 'Payment could not be verified.');
    return data;
  }

  function loadSubscriptionStatus() {
    return invokeSubscriptionFunction('subscription-status', {});
  }

  async function resetMyWorkspace() {
    const { data, error } = await client().rpc('reset_my_fundi_workspace');
    if (error) throw error;
    if (!data || data.success !== true) throw new Error(data?.error || 'Workspace reset was not confirmed.');
    return data;
  }

  async function redeemFounderCode(code) {
    const { data, error } = await client().rpc('redeem_founder_code', { p_code: code });
    if (error) throw new Error(error.message || 'Promo-code redemption failed.');
    if (!data || data.success !== true) throw new Error(data?.error || 'The subscription service did not confirm redemption.');
    return data;
  }

  async function invokeCustomerPortal(body) {
    const { data, error } = await client().functions.invoke(
      'customer-portal',
      { body }
    );

    if (error) {
      let message = error.message || 'The customer portal service could not be reached.';
      if (error.context instanceof Response) {
        try {
          const response = await error.context.clone().json();
          message = response.error || response.message || message;
        } catch (readError) {
          console.warn('Could not read the customer portal error response.', readError);
        }
      }
      throw new Error(message);
    }

    if (!data || data.success !== true) {
      throw new Error(data?.error || 'The customer portal did not confirm the request.');
    }
    return data;
  }

  function createQuotationShareLink({
    quotationId,
    customerId,
    portalUrl,
    unverifiedConfirmation
  }) {
    // The currently deployed customer-portal Edge Function supports `create_link`.
    // Keep quotation_id as supplemental context; older handlers safely ignore it.
    return invokeCustomerPortal({
      action: 'create_link',
      quotation_id: quotationId,
      customer_id: customerId,
      portal_url: portalUrl,
      unverified_confirmation: unverifiedConfirmation
    });
  }

  function recordWhatsAppOpenAttempt({
    linkId,
    phoneE164,
    outcome,
    unverifiedConfirmation
  }) {
    return invokeCustomerPortal({
      action: 'record_whatsapp_open_attempt',
      link_id: linkId,
      phone_e164: phoneE164,
      outcome,
      unverified_confirmation: unverifiedConfirmation
    });
  }

  function revokeQuotationShareLinks(quotationId) {
    return invokeCustomerPortal({
      action: 'revoke_quotation_links',
      quotation_id: quotationId
    });
  }

 window.FundiFlowDB = {
    load,
    loadAll,
    create,
    saveDraftQuotation,
    update,
    remove,
    startSubscriptionPayment,
    submitFeatureUnlockPayment,
    verifyCustomerInvoicePayment,
    loadSubscriptionStatus,
    redeemFounderCode,
    resetMyWorkspace,
    createQuotationShareLink,
    recordWhatsAppOpenAttempt,
    revokeQuotationShareLinks
};
})();
