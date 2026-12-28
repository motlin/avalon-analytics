import {route} from 'rwsdk/router';
import {FindingsPage} from './FindingsPage';

export const findingsRoutes = [route('/findings', [FindingsPage])];
