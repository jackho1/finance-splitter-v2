import { useEffect, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/apiUtils';
import { notify, notifyError } from '../utils/notify';

/** The Offset page's split plans. savePlan and deletePlan resolve to whether they worked. */
export const useSplitPlans = () => {
  const [plans, setPlans] = useState([]);

  useEffect(() => {
    axios.get(getApiUrl('/offset-split-plans'))
      .then(response => setPlans(response.data.data))
      .catch(error => notifyError(error, 'Failed to load split plans'));
  }, []);

  const savePlan = async (plan) => {
    try {
      const response = plan.id
        ? await axios.put(getApiUrl(`/offset-split-plans/${plan.id}`), plan)
        : await axios.post(getApiUrl('/offset-split-plans'), plan);
      const saved = response.data.data;
      setPlans(prev => (plan.id ? prev.map(p => (p.id === saved.id ? saved : p)) : [...prev, saved]));
      notify(response.data.message);
      return true;
    } catch (error) {
      notifyError(error, 'Failed to save the split plan');
      return false;
    }
  };

  const deletePlan = async (plan) => {
    try {
      const response = await axios.delete(getApiUrl(`/offset-split-plans/${plan.id}`));
      setPlans(prev => prev.filter(p => p.id !== plan.id));
      notify(response.data.message);
      return true;
    } catch (error) {
      notifyError(error, 'Failed to delete the split plan');
      return false;
    }
  };

  return { plans, savePlan, deletePlan };
};
